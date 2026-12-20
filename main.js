'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, dialog, Menu, clipboard } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const { connect } = require('./src/node'), { Wallets, status, say, checkAddresses } = require('./src/wallets'), phrase = require('./src/phrase');

// 'regtest' is a private practice chain with fake coins, for testing only
const NETWORK = !app.isPackaged && process.env.ZSIDE_NET === 'regtest' ? 'regtest' : 'mainnet', TABS = 52;
let win, wallets, active = null, draft = null, quitting = false;
const views = new Map(); // wallet id -> its page. Every wallet has a page of its own, so nothing can mix them up.

// What a wallet's page can ask for. s is always the wallet that page belongs to.
const pages = {
  template: () => fs.readFileSync(path.join(__dirname, 'ui', 'template.html'), 'utf8'),
  info: (s) => ({ kind: s.entry.kind, name: s.entry.name }),
  snapshot: (s) => s.snapshot(),
  status: (s) => status(s.wallet.node),
  labels: (s) => s.store.get('labels', {}),
  setLabel: (s, key, text) => { if (typeof key !== 'string' || typeof text !== 'string') return; const l = s.store.get('labels', {}); if (text.trim()) l[key] = text.slice(0, 500); else delete l[key]; s.store.save(); },
  newAddress: (s, priv) => s.wallet.node.rpc(priv ? 'get_new_shielded_address' : 'get_new_transparent_address'),
  depositAddress: (s, addr) => s.wallet.node.rpc('format_deposit_address', addr),
  preview: (s, kind, args) => s.wallet.preview(kind, args),
  prepare: async (s, kind, args) => { try { return await s.wallet.prepare(kind, args, () => s.snapshot()); } catch (e) { return { error: say(e) === 'not running' ? 'Your zSide node is not running.' : say(e) }; } },
  confirm: (s, id) => s.wallet.confirm(id),
  hideLost: (s) => s.wallet.hideLost(),
  lookForCoins: (s) => s.wallet.lookForCoins(),
  copy: (_s, text) => clipboard.writeText(String(text)),
  connection: (s) => s.config(),
  testConnection: async (s, c) => { const t = s.own ? { zside: s.zside, enforcer: c.enforcer } : c; try { checkAddresses(t); } catch (e) { return { error: e.message }; } return status(connect(t)); },
  setConnection: (s, c) => s.setConnection(c),
  rename: (s, name) => { const r = wallets.rename(s.entry.id, name); if (!r.error) tellTabs(); return r; },
  closeWallet: async (s) => { const { id } = s.entry, r = await wallets.close(id); if (r.error) return r; const v = views.get(id); views.delete(id); win.contentView.removeChildView(v); setImmediate(() => v.webContents.close()); select(wallets.list.find((w) => w.open)?.id ?? null); return {}; },
  exportLabels: async (s) => { const r = await dialog.showSaveDialog(win, { defaultPath: s.entry.name.replace(/[/:\\]/g, '-') + ' labels.json' }); if (r.canceled) return ''; fs.writeFileSync(r.filePath, JSON.stringify(s.store.get('labels', {}), null, 2)); return 'Labels saved.'; },
  importLabels: async (s) => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Labels', extensions: ['json'] }], properties: ['openFile'] }); if (r.canceled) return '';
    try { const l = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')), ok = Object.entries(l).filter(([k, v]) => /^(tx|coin|addr):/.test(k) && typeof v === 'string'); if (!ok.length) return 'That file has no labels in it.'; Object.assign(s.store.get('labels', {}), Object.fromEntries(ok)); s.store.save(); return ok.length + ' labels added.'; } catch { return 'That file could not be read.'; }
  },
};
// What the tab bar and the New wallet page can ask for
const shell = {
  tabs: () => tabs(),
  select: (id) => select(id),
  detect: async () => (await status(connect({ zside: 'http://127.0.0.1:9', enforcer: wallets.options.enforcer }))).enforcer.ok,
  // Checks the name, then makes the 12 words. They stay in memory until the wallet is created.
  begin: (f) => { const error = wallets.nameProblem(f.name); if (error) return { error }; draft = { name: f.name, mode: f.mode, phrase: phrase.create(), quiz: phrase.quiz() }; return { words: draft.phrase.split(' '), quiz: draft.quiz }; },
  create: (answers) => { if (!draft) return { error: 'Start again.' }; const w = draft.phrase.split(' '); if (!draft.quiz.every((n, i) => phrase.clean(answers[i]) === w[n])) return { error: 'Those words do not match. Go back and check what you wrote down.' }; const r = wallets.add(draft); if (!r.error) { draft = null; show(r.id); } return r; },
  cancel: () => { draft = null; },
  restore: (f) => { const error = wallets.nameProblem(f.name) || phrase.problem(f.phrase); if (error) return { error }; const r = wallets.add({ name: f.name, mode: f.mode, phrase: phrase.clean(f.phrase), restore: true }); if (!r.error) show(r.id); return r; },
  reopen: (id) => { wallets.open(id); show(id); },
};

const tabs = () => ({ active, open: wallets.list.filter((w) => w.open).map(({ id, name }) => ({ id, name })), closed: wallets.list.filter((w) => !w.open).map(({ id, name }) => ({ id, name })) });
const tellTabs = () => win.webContents.send('tabs', tabs());
function layout() { const [width, height] = win.getContentSize(); for (const v of views.values()) v.setBounds({ x: 0, y: TABS, width, height: Math.max(0, height - TABS) }); }
function select(id) { active = views.has(id) ? id : null; for (const [k, v] of views) v.setVisible(k === active); if (active) { wallets.file.data.active = active; wallets.file.save(); views.get(active).webContents.focus(); } else win.webContents.focus(); layout(); tellTabs(); }
function lock(contents) { contents.setWindowOpenHandler(() => ({ action: 'deny' })); contents.on('will-navigate', (e) => e.preventDefault()); contents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false)); }
const prefs = (file) => ({ preload: path.join(__dirname, file), contextIsolation: true, sandbox: true, nodeIntegration: false });
function show(id) { if (!views.has(id)) { const v = new WebContentsView({ webPreferences: prefs('preload.js') }); v.setBackgroundColor('#121212'); lock(v.webContents); views.set(id, v); win.contentView.addChildView(v); v.webContents.loadFile(path.join(__dirname, 'ui', 'index.html')); } select(id); }

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  const home = app.getPath('userData');
  wallets = new Wallets({ home, network: NETWORK, binary: app.isPackaged ? path.join(process.resourcesPath, 'thunder-orchard') : path.join(__dirname, 'build', 'thunder-orchard'), enforcer: (NETWORK === 'regtest' && process.env.ZSIDE_ENFORCER) || 'http://127.0.0.1:50051' });
  for (const [name, fn] of Object.entries(pages)) ipcMain.handle(name, (e, ...args) => { const id = [...views].find(([, v]) => v.webContents.mainFrame === e.senderFrame)?.[0], s = id && wallets.sessions.get(id); if (!s) throw new Error('Refused'); return fn(s, ...args); });
  for (const [name, fn] of Object.entries(shell)) ipcMain.handle('shell:' + name, (e, ...args) => { if (e.senderFrame !== win.webContents.mainFrame) throw new Error('Refused'); return fn(...args); });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'File', submenu: [{ label: 'New Wallet', accelerator: 'CmdOrCtrl+N', click: () => select(null) }] }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] }, { role: 'windowMenu' }]));
  win = new BrowserWindow({ width: 1280, height: 920, minWidth: 720, minHeight: 560, show: app.isPackaged || !process.env.ZSIDE_SHOT, backgroundColor: '#121212', title: 'zSide Wallet', webPreferences: prefs('preload-shell.js') });
  lock(win.webContents); win.on('resize', layout); win.loadFile(path.join(__dirname, 'ui', 'shell.html'));
  const open = wallets.list.filter((w) => w.open).map((w) => w.id), last = wallets.file.data.active;
  win.webContents.once('did-finish-load', () => { for (const id of open) { wallets.open(id); show(id); } select(open.includes(last) ? last : open[0] ?? null); });
  if (process.env.ZSIDE_SHOT && !app.isPackaged) win.setOpacity(0), win.showInactive(), require(NETWORK === 'regtest' ? (process.env.ZSIDE_TEST === 'create' ? './test/create' : './test/pay') : './test/drive')({ win, app, views, wallets });
});
app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
// Before closing, let a payment finish and shut the zSide nodes down properly
app.on('before-quit', (e) => {
  if (!wallets || quitting === 'done') return; e.preventDefault(); if (quitting) return; quitting = true;
  (async () => { for (let i = 0; i < 900 && wallets.sending(); i++) await new Promise((r) => setTimeout(r, 200)); await wallets.stopAll(); quitting = 'done'; app.quit(); })();
});
app.on('window-all-closed', () => app.quit());
