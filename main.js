'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, dialog, Menu, clipboard, net, shell: finder } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const { connect } = require('./src/node'), { Wallets, status, say, checkAddresses } = require('./src/wallets'), phrase = require('./src/phrase'), passwords = require('./src/password'), labels = require('./src/labels'), { newSpelling } = require('./src/spend'), { Updates } = require('./src/update');

// 'regtest' is a private practice chain with fake coins, for testing only
const NETWORK = !app.isPackaged && process.env.ZSIDE_NET === 'regtest' ? 'regtest' : 'mainnet', TABS = 52, BANNER = 44;
let win, wallets, updates, active = null, page = null, draft = null, quitting = false;
const views = new Map(); // wallet id -> its page. Every wallet has a page of its own, so nothing can mix them up.

// What a wallet's page can ask for. s is always the wallet that page belongs to.
const pages = {
  template: () => fs.readFileSync(path.join(__dirname, 'ui', 'template.html'), 'utf8'),
  info: (s) => ({ kind: s.entry.kind, name: s.entry.name, file: s.entry.file || '' }),
  snapshot: (s) => s.snapshot(),
  status: (s) => status(s.wallet.node),
  labels: (s) => s.store.get('labels', {}),
  setLabel: (s, key, text, carry) => { if (typeof key !== 'string' || typeof text !== 'string' || !/^(tx|coin|addr):/.test(key)) return; const l = labels.set(s.store.get('labels', {}), carry === true ? s.wallet?.last : null, key, text); s.store.save(); return l; },
  newAddress: (s, priv) => s.wallet.node.rpc(priv ? 'get_new_shielded_address' : 'get_new_transparent_address').then(newSpelling),
  depositAddress: (s, addr) => s.wallet.node.rpc('format_deposit_address', addr),
  preview: (s, kind, args) => s.wallet.preview(kind, args),
  prepare: async (s, kind, args) => { if (!s.active) return { error: 'This wallet is still updating. Try again in a moment.' }; try { return await s.wallet.prepare(kind, args, () => s.snapshot()); } catch (e) { return { error: say(e) === 'not running' ? 'Your zSide node is not running.' : say(e) }; } },
  confirm: (s, id) => (s.active && !s.looking ? s.wallet.confirm(id) : { error: 'This wallet is still updating. Nothing was sent. Start again.' }),
  hideLost: (s) => s.wallet.hideLost(),
  lookForCoins: (s) => s.lookForCoins(),
  copy: (_s, text) => clipboard.writeText(String(text)),
  connection: (s) => s.config(),
  testConnection: async (s, c) => { const t = s.own ? { zside: s.zside, enforcer: c.enforcer } : c; try { checkAddresses(t); } catch (e) { return { error: e.message }; } return status(connect(t)); },
  setConnection: (s, c) => s.setConnection(c),
  servers: (s) => s.servers(),
  setServer: (s, id) => s.setServer(id),
  testServer: (s, id) => s.testServer(id),
  rename: (s, name) => { const r = wallets.rename(s.entry.id, name); if (!r.error) tellTabs(); return r; },
  closeWallet: (s) => closeTab(s.entry.id),
  changePassword: (s) => { go('password', s.entry.id); },
  showPhrase: (s) => { if (s.own) go('phrase', s.entry.id); },
  about: () => updates.info(),
  checkUpdate: () => updates.check(),
  autoUpdate: (_s, on) => updates.setAuto(on),
  showUpdate: () => { if (updates.notice) go('update'); },
  showFile: (s) => { if (s.entry.file) finder.showItemInFolder(s.entry.file); },
  exportLabels: async (s) => { const r = await dialog.showSaveDialog(win, { defaultPath: s.entry.name.replace(/[/:\\]/g, '-') + ' labels.json' }); if (r.canceled) return ''; fs.writeFileSync(r.filePath, JSON.stringify(s.store.get('labels', {}), null, 2)); return 'Labels saved.'; },
  importLabels: async (s) => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Labels', extensions: ['json'] }], properties: ['openFile'] }); if (r.canceled) return '';
    try { const l = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')), ok = Object.entries(l).filter(([k, v]) => /^(tx|coin|addr):/.test(k) && typeof v === 'string'); if (!ok.length) return 'That file has no labels in it.'; Object.assign(s.store.get('labels', {}), labels.respell(Object.fromEntries(ok))); s.store.save(); return ok.length + ' labels added.'; } catch { return 'That file could not be read.'; }
  },
};
// What the tab bar and the pages around the wallets can ask for
const shell = {
  tabs: () => tabs(),
  select: (id) => select(id),
  detect: async () => (await status(connect({ zside: 'http://127.0.0.1:9', enforcer: wallets.options.enforcer }))).enforcer.ok,
  // Checks the form, then makes the 12 words. They stay in memory until the wallet is created.
  begin: (f) => { const error = wallets.nameProblem(f.name, wallets.fileFor(f.name)) || passwords.problem(f.password, f.again, f.name); if (error) return { error }; draft = { ...f, phrase: phrase.create(), quiz: phrase.quiz() }; return { words: draft.phrase.split(' '), quiz: draft.quiz }; },
  create: async (answers) => { if (!draft) return { error: 'Start again.' }; const w = draft.phrase.split(' '); if (!draft.quiz.every((n, i) => phrase.clean(answers[i]) === w[n])) return { error: 'Those words do not match. Go back and check what you wrote down.' }; const r = await wallets.add(draft); if (!r.error) { draft = null; select(r.id); } return r; },
  cancel: () => { draft = null; home(); },
  restore: async (f) => { const error = phrase.problem(f.phrase); if (error) return { error }; const r = await wallets.add({ ...f, phrase: phrase.clean(f.phrase), restore: true }); if (!r.error) select(r.id); return r; },
  page: (p) => go(p),
  home: () => home(),
  download: () => finder.openExternal(updates.page),
  open: () => openFile(),
  unlock: async (id, password) => { const r = await wallets.unlock(id, password); if (!r.error) select(id); return r; },
  protect: async (id, a, b) => { const r = await wallets.protect(id, a, b); if (!r.error) select(id); return r; },
  changePassword: (id, a, b, c) => wallets.session(id).changePassword(a, b, c),
  strength: (password, name) => passwords.strength(password, name),
  words: (id, password) => wallets.session(id).words(password),
  addWords: (id, password, text) => wallets.session(id).addWords(password, text),
  close: async (id) => { const r = await closeTab(id); if (r.error) dialog.showMessageBox(win, { message: 'This wallet cannot be closed yet.', detail: r.error }); },
};

const tabs = () => ({ active, page, open: wallets.list.filter((w) => w.open).map(({ id, name, file }) => ({ id, name, file, state: wallets.state(id) })), folder: wallets.options.folder, connected: !!wallets.file.data.connection, version: updates.version, update: updates.notice });
const tellTabs = () => win.webContents.send('tabs', tabs());
const home = () => select(wallets.list.find((w) => w.open && w.id === wallets.file.data.active)?.id ?? wallets.list.find((w) => w.open)?.id ?? null);
function go(p, id = null) { page = p; active = id; for (const v of views.values()) v.setVisible(false); win.webContents.focus(); tellTabs(); }
async function openFile() {
  fs.mkdirSync(wallets.options.folder, { recursive: true, mode: 0o700 });
  const r = await dialog.showOpenDialog(win, { title: 'Open Wallet', defaultPath: wallets.options.folder, filters: [{ name: 'zSide wallets', extensions: ['zside'] }], properties: ['openFile'] }); if (r.canceled) return;
  try { select(wallets.openFile(r.filePaths[0])); } catch (e) { dialog.showMessageBox(win, { type: 'error', message: 'That wallet could not be opened.', detail: e.message }); }
}
async function closeTab(id) {
  const r = await wallets.close(id); if (r.error) return r; const v = views.get(id); views.delete(id);
  if (v) { win.contentView.removeChildView(v); setImmediate(() => v.webContents.close()); } if (active === id) home(); else tellTabs(); return {};
}
function layout() { const [width, height] = win.getContentSize(), y = TABS + (updates.notice?.urgent ? BANNER : 0); for (const v of views.values()) v.setBounds({ x: 0, y, width, height: Math.max(0, height - y) }); }
// Shows a wallet, or the page that asks for its password. The zSide node then works for that wallet.
function select(id) {
  if (id === null) return go('home'); page = null; active = id; wallets.file.data.active = id; wallets.file.save();
  const open = wallets.state(id) === 'open'; if (open) { const s = wallets.session(id); if (s.own) wallets.engine.want(s); if (!views.has(id)) addView(id); }
  for (const [k, v] of views) v.setVisible(open && k === id); if (open) views.get(id).webContents.send('wake'); (open ? views.get(id) : win).webContents.focus(); layout(); tellTabs();
}
function lock(contents) { contents.setWindowOpenHandler(() => ({ action: 'deny' })); contents.on('will-navigate', (e) => e.preventDefault()); contents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false)); }
const prefs = (file) => ({ preload: path.join(__dirname, file), contextIsolation: true, sandbox: true, nodeIntegration: false });
function addView(id) { const v = new WebContentsView({ webPreferences: prefs('preload.js') }); v.setBackgroundColor('#121212'); lock(v.webContents); views.set(id, v); win.contentView.addChildView(v); v.webContents.loadFile(path.join(__dirname, 'ui', 'index.html')); }

// Veil was called zSide Wallet: bring over its folders the first time (before anything is written to the new one)
if (app.isPackaged) { const home = app.getPath('home'), lib = path.dirname(app.getPath('userData')); try { require('./src/migrate').migrate({ oldData: path.join(lib, 'zSide Wallet'), newData: app.getPath('userData'), oldWallets: path.join(home, 'zSide Wallets'), newWallets: path.join(home, 'Veil Wallets') }); } catch (e) { console.error('Could not move the zSide Wallet folders: ' + e.message); } }

if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(async () => {
  const userData = app.getPath('userData');
  wallets = new Wallets({ home: userData, folder: app.isPackaged ? path.join(app.getPath('home'), 'Veil Wallets') : path.join(userData, 'Veil Wallets'), network: NETWORK, binary: app.isPackaged ? path.join(process.resourcesPath, 'thunder-orchard') : path.join(__dirname, 'build', 'thunder-orchard'), publicServer: NETWORK === 'regtest' ? process.env.ZSIDE_PUBLIC : '', onLive: (id) => views.get(id)?.webContents.send('wake'), enforcer: (NETWORK === 'regtest' && process.env.ZSIDE_ENFORCER) || 'http://127.0.0.1:50051' });
  const practice = NETWORK === 'regtest' || (!app.isPackaged && !!process.env.ZSIDE_SHOT); // tests never ask GitHub
  updates = new Updates({ version: app.getVersion(), store: wallets.file, fetch: practice ? null : (...a) => net.fetch(...a), changed: () => { layout(); tellTabs(); } });
  await wallets.cleanUp();
  for (const [name, fn] of Object.entries(pages)) ipcMain.handle(name, (e, ...args) => { const id = [...views].find(([, v]) => v.webContents.mainFrame === e.senderFrame)?.[0], s = id && wallets.sessions.get(id); if (!s) throw new Error('Refused'); return fn(s, ...args); });
  for (const [name, fn] of Object.entries(shell)) ipcMain.handle('shell:' + name, (e, ...args) => { if (e.senderFrame !== win.webContents.mainFrame) throw new Error('Refused'); return fn(...args); });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { label: 'File', submenu: [{ label: 'New Wallet', accelerator: 'CmdOrCtrl+N', click: () => go('new') }, { label: 'Open Wallet\u2026', accelerator: 'CmdOrCtrl+O', click: () => openFile() }, { label: 'Restore Wallet', click: () => go('restore') }, { type: 'separator' }, { label: 'Close Wallet', accelerator: 'CmdOrCtrl+W', click: async () => { if (active === null || page) return; shell.close(active); } }] }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] }, { role: 'windowMenu' }]));
  win = new BrowserWindow({ width: 1280, height: 920, minWidth: 720, minHeight: 560, show: app.isPackaged || !process.env.ZSIDE_SHOT, backgroundColor: '#121212', title: 'Veil', webPreferences: prefs('preload-shell.js') });
  lock(win.webContents); win.on('resize', layout); win.loadFile(path.join(__dirname, 'ui', 'shell.html'));
  win.webContents.once('did-finish-load', () => { home(); updates.start(); });
  if (process.env.ZSIDE_SHOT && !app.isPackaged) win.setOpacity(0), win.showInactive(), require(NETWORK === 'regtest' ? (process.env.ZSIDE_TEST === 'create' ? './test/create' : './test/pay') : './test/drive')({ win, app, views, wallets, updates });
});
app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
// Before closing, let a payment finish and shut the zSide nodes down properly
app.on('before-quit', (e) => {
  if (!wallets || quitting === 'done') return; e.preventDefault(); if (quitting) return; quitting = true;
  (async () => { for (let i = 0; i < 900 && wallets.sending(); i++) await new Promise((r) => setTimeout(r, 200)); await wallets.engine.shutdown(); quitting = 'done'; app.quit(); })();
});
app.on('window-all-closed', () => app.quit());
