'use strict';
const { app, BrowserWindow, ipcMain, dialog, Menu, clipboard } = require('electron');
const fs = require('node:fs'), path = require('node:path');
const { connect } = require('./src/node'), { Wallet, Store } = require('./src/wallet');

const DEFAULTS = { mode: 'bitwindow', zside: 'http://127.0.0.1:6098', enforcer: 'http://127.0.0.1:50051' };
// 'regtest' is a private practice chain with fake coins, for testing only
const NETWORK = !app.isPackaged && process.env.ZSIDE_NET === 'regtest' ? 'regtest' : 'mainnet';
let win, store, node, wallet;
const config = () => ({ ...DEFAULTS, ...store.get('connection', {}) });
const local = (u) => ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);

// The zSide node holds the keys and has no password, so it must be on this computer.
// An enforcer elsewhere has to use an encrypted address.
function checkAddresses({ zside, enforcer }) {
  let z, e; try { z = new URL(zside); e = new URL(enforcer); } catch { throw new Error('That is not a valid address.'); }
  if (z.protocol !== 'http:' || !local(z)) throw new Error('The zSide node holds your keys, so it has to run on this computer.');
  if (!(e.protocol === 'https:' || (e.protocol === 'http:' && local(e)))) throw new Error('An enforcer on another computer needs an https address.');
}
function reconnect() { const c = config(); const { zside, enforcer } = c.mode === 'bitwindow' ? DEFAULTS : c; node = connect({ zside, enforcer }); wallet = new Wallet(node, store, NETWORK); }

const say = (e) => { const m = String(e?.cause?.code || e?.message || e); return /ECONNREFUSED|fetch failed|ECONNRESET/.test(m) ? 'not running' : m; };
async function status(n = node) {
  const [z, e] = await Promise.allSettled([n.rpc('getblockcount'), n.enforcer('GetChainTip', {})]);
  return { zside: z.status === 'fulfilled' ? { ok: true, height: z.value } : { ok: false, why: say(z.reason) }, enforcer: e.status === 'fulfilled' ? { ok: true, height: e.value.blockHeaderInfo.height } : { ok: false, why: say(e.reason) } };
}

let busy = null;
const handlers = {
  template: () => fs.readFileSync(path.join(__dirname, 'ui', 'template.html'), 'utf8'),
  snapshot: () => (busy ??= wallet.snapshot().catch((e) => ({ error: say(e) })).finally(() => { busy = null; })),
  status: () => status(),
  labels: () => store.get('labels', {}),
  setLabel: (key, text) => { if (typeof key !== 'string' || typeof text !== 'string') return; const l = store.get('labels', {}); if (text.trim()) l[key] = text.slice(0, 500); else delete l[key]; store.save(); },
  newAddress: (priv) => node.rpc(priv ? 'get_new_shielded_address' : 'get_new_transparent_address'),
  depositAddress: (addr) => node.rpc('format_deposit_address', addr),
  preview: (kind, args) => wallet.preview(kind, args),
  prepare: async (kind, args) => { try { return await wallet.prepare(kind, args, () => handlers.snapshot()); } catch (e) { return { error: say(e) === 'not running' ? 'Your zSide node is not running.' : say(e) }; } },
  confirm: (id) => wallet.confirm(id),
  hideLost: () => wallet.hideLost(),
  lookForCoins: () => wallet.lookForCoins(),
  copy: (text) => clipboard.writeText(String(text)),
  connection: () => config(),
  testConnection: async (c) => { try { checkAddresses(c); } catch (e) { return { error: e.message }; } return status(connect(c)); },
  setConnection: (c) => { if (wallet.sending) return { error: 'Wait until your payment has been sent.' }; const next = { mode: c.mode === 'own' ? 'own' : 'bitwindow', zside: String(c.zside), enforcer: String(c.enforcer) }; if (next.mode === 'own') { try { checkAddresses(next); } catch (e) { return { error: e.message }; } } store.data.connection = next; store.save(); reconnect(); return {}; },
  exportLabels: async () => { const r = await dialog.showSaveDialog(win, { defaultPath: 'zSide wallet labels.json' }); if (r.canceled) return ''; fs.writeFileSync(r.filePath, JSON.stringify(store.get('labels', {}), null, 2)); return 'Labels saved.'; },
  importLabels: async () => {
    const r = await dialog.showOpenDialog(win, { filters: [{ name: 'Labels', extensions: ['json'] }], properties: ['openFile'] }); if (r.canceled) return '';
    try { const l = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')), ok = Object.entries(l).filter(([k, v]) => /^(tx|coin|addr):/.test(k) && typeof v === 'string'); if (!ok.length) return 'That file has no labels in it.'; Object.assign(store.get('labels', {}), Object.fromEntries(ok)); store.save(); return ok.length + ' labels added.'; } catch { return 'That file could not be read.'; }
  },
};

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
app.whenReady().then(() => {
  store = new Store(path.join(app.getPath('userData'), 'wallet-data.json')); reconnect();
  for (const [name, fn] of Object.entries(handlers)) ipcMain.handle(name, (e, ...args) => { if (e.senderFrame !== win?.webContents.mainFrame) throw new Error('Refused'); return fn(...args); });
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] }, { role: 'windowMenu' }]));
  win = new BrowserWindow({ width: 1280, height: 900, minWidth: 720, minHeight: 560, show: app.isPackaged || !process.env.ZSIDE_SHOT, backgroundColor: '#121212', title: 'zSide Wallet', webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (process.env.ZSIDE_SHOT && !app.isPackaged) require(NETWORK === 'regtest' ? './test/pay' : './test/drive')(win, app);
});
// Closing while a payment is being handed to the node waits for it to finish
app.on('before-quit', (e) => { if (wallet?.sending) { e.preventDefault(); const t = setInterval(() => { if (!wallet.sending) { clearInterval(t); app.quit(); } }, 200); } });
app.on('window-all-closed', () => app.quit());
