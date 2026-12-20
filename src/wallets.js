// The list of wallets. Each one is a tab, with its own folder, labels and zSide node.
'use strict';
const path = require('node:path'), { randomUUID } = require('node:crypto');
const { connect } = require('./node'), { Wallet, Store } = require('./wallet'), { Runner } = require('./runner');

const LOCAL = 'http://127.0.0.1:50051', PUBLIC = 'https://seed.ecash.eu.com/enforcer', BITWINDOW = { zside: 'http://127.0.0.1:6098', enforcer: LOCAL };
const isLocal = (u) => ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
// The zSide node holds the keys and has no password, so it must be on this computer. An enforcer elsewhere has to use an encrypted address.
function checkAddresses({ zside, enforcer }) {
  let z, e; try { z = new URL(zside); e = new URL(enforcer); } catch { throw new Error('That is not a valid address.'); }
  if (z.protocol !== 'http:' || !isLocal(z)) throw new Error('The zSide node holds your keys, so it has to run on this computer.');
  if (!(e.protocol === 'https:' || (e.protocol === 'http:' && isLocal(e)))) throw new Error('An enforcer on another computer needs an https address.');
}

class Session {
  constructor(entry, { home, binary, network, enforcer }) {
    this.entry = entry; this.network = network; this.bitwindow = { ...BITWINDOW, ...(enforcer ? { enforcer } : {}) }; this.own = entry.kind === 'app'; this.busy = null; this.move = { height: -1, at: 0 };
    const dir = this.own ? path.join(home, 'wallets', entry.id) : home; this.store = new Store(path.join(dir, 'wallet-data.json'));
    if (this.own) {
      const peer = network === 'regtest' ? '127.0.0.1:24098' : '127.0.0.1:4098';
      this.runner = new Runner({ binary, dir, network, enforcer: () => this.addresses().enforcer, peers: () => (this.config().mode === 'bitwindow' ? [peer] : []), onPort: (zside) => this.attach(zside) });
    }
    this.attach(this.own ? 'http://127.0.0.1:9' : this.addresses().zside); // port 9: nothing answers until the node has started
  }
  config() { return { mode: 'bitwindow', zside: BITWINDOW.zside, enforcer: LOCAL, ...this.store.get('connection', {}) }; }
  addresses() { const c = this.config(); return c.mode === 'bitwindow' ? this.bitwindow : c.mode === 'public' ? { zside: c.zside, enforcer: PUBLIC } : c; }
  attach(zside) { const node = connect({ zside, enforcer: this.addresses().enforcer }); this.zside = zside; if (this.wallet) this.wallet.node = node; else this.wallet = new Wallet(node, this.store, this.network); }
  async start() { if (this.runner) await this.runner.start(); }
  async stop() { if (this.runner) await this.runner.stop(); }

  // Why this wallet cannot be shown right now, and what to do about it
  help(hasData) {
    if (!this.own) return hasData ? 'Lost the connection to your zSide node. Showing what was last known.' : 'Your zSide node is not running. Open BitWindow and start zSide, and this wallet will connect by itself.';
    const mode = this.config().mode;
    if (this.runner.why === 'enforcer') return mode === 'bitwindow' ? 'Cannot reach eCash through BitWindow. Open BitWindow, or switch to the public server in Settings. This wallet keeps trying.' : mode === 'public' ? 'Cannot reach the public eCash server. Check your internet connection. This wallet keeps trying.' : 'Cannot reach your enforcer. Check its address in Settings. This wallet keeps trying.';
    if (this.runner.fails > 2) return 'This wallet\u2019s zSide node keeps stopping. It said: ' + (this.runner.tail || 'nothing').trim().split('\n').pop().slice(0, 200);
    return 'Starting this wallet\u2019s zSide node\u2026';
  }

  // The first start fetches every eCash block header, and the node only saves them once it has them all
  gettingHeaders() {
    const p = this.runner.progress, far = p && p.all > 1000 ? Math.floor(100 * (1 - p.left / p.all)) : null;
    return `Getting ready for the first time${far === null ? '' : ': ' + far + '% of the eCash block headers'}. This takes ${this.config().mode === 'public' ? 'about 5 minutes with the public server' : 'a minute or two'}. Keep the app open, or it has to start over.`;
  }

  // New blocks still pouring in means the node has not caught up yet
  catchingUp(height) { const now = Date.now(); if (height !== this.move.height) this.move = { height, at: now, jump: this.move.height < 0 || height - this.move.height > 2 || (this.move.jump && now - this.move.at < 20000) }; return height === 0 || (this.move.jump && now - this.move.at < 20000); }

  // Keeps 20 unused addresses of each kind ready. A new wallet starts with none.
  async topUp(s) {
    let added = 0;
    for (const [type, method] of [['Public', 'get_new_transparent_address'], ['Private', 'get_new_shielded_address']]) for (let n = s.addrs.filter((a) => a.type === type && !a.count).length; n < 20; n++, added++) await this.wallet.node.rpc(method);
    return added > 0;
  }

  snapshot() { return (this.busy ??= this.look().finally(() => { this.busy = null; })); }
  async look() {
    const w = this.wallet;
    try {
      if (!this.own) return { ...(await w.snapshot()), syncing: '' };
      const height = await w.node.rpc('getblockcount'); this.runner.seedTaken(); this.runner.why = ''; this.runner.fails = 0;
      // A restored wallet needs its addresses before the blocks come in, or the node overlooks the coins on them
      if (this.store.get('restore', '') === 'addresses') { for (let i = 0; i < 100; i++) await w.node.rpc('get_new_transparent_address'); this.store.data.restore = 'look'; this.store.save(); }
      w.catchingUp = this.catchingUp(height);
      if (!w.catchingUp && this.store.get('restore', '') === 'look') { await w.lookForCoins(20, 5); this.store.data.restore = ''; this.store.save(); }
      let s = await w.snapshot(); if (await this.topUp(s)) s = await w.snapshot();
      const waiting = this.store.get('restore', '') !== '';
      return { ...s, syncing: w.catchingUp || waiting ? (height ? `Catching up with zSide: ${height.toLocaleString('en-US')} blocks so far.` : this.gettingHeaders()) + (waiting ? ' Your coins appear when it is done.' : ' Your balance may be incomplete until it is done.') : '' };
    } catch (e) { const why = say(e); return why === 'not running' ? { error: why, help: this.help(!!w.last) } : { error: why, help: 'Could not read the wallet: ' + why }; }
  }
  async setConnection(c) {
    if (this.wallet.sending) return { error: 'Wait until your payment has been sent.' };
    const modes = this.own ? ['bitwindow', 'own', 'public'] : ['bitwindow', 'own'], next = { mode: modes.includes(c.mode) ? c.mode : 'bitwindow', zside: this.own ? BITWINDOW.zside : String(c.zside), enforcer: String(c.enforcer) };
    if (next.mode === 'own') try { checkAddresses(next); } catch (e) { return { error: e.message }; }
    this.store.data.connection = next; this.store.save();
    if (this.own) { this.attach(this.zside); this.runner.restart(); } else { const { zside } = this.addresses(); this.wallet = null; this.attach(zside); }
    return {};
  }
}

const say = (e) => { const m = String(e?.cause?.code || e?.message || e); return /ECONNREFUSED|fetch failed|ECONNRESET|bad port|EADDRNOTAVAIL/.test(m) ? 'not running' : m; };
async function status(n) {
  const [z, e] = await Promise.allSettled([n.rpc('getblockcount'), n.enforcer('GetChainTip', {})]);
  return { zside: z.status === 'fulfilled' ? { ok: true, height: z.value } : { ok: false, why: say(z.reason) }, enforcer: e.status === 'fulfilled' ? { ok: true, height: e.value.blockHeaderInfo.height } : { ok: false, why: say(e.reason) } };
}

class Wallets {
  constructor(options) { this.options = options; this.file = new Store(path.join(options.home, 'wallets.json')); this.sessions = new Map(); this.file.get('wallets', [{ id: 'bitwindow', name: 'BitWindow', kind: 'bitwindow', open: true }]); this.file.save(); }
  get list() { return this.file.data.wallets; }
  entry(id) { const e = this.list.find((w) => w.id === id); if (!e) throw new Error('No such wallet'); return e; }
  open(id) { const e = this.entry(id); e.open = true; this.file.save(); let s = this.sessions.get(id); if (!s) { s = new Session(e, this.options); this.sessions.set(id, s); s.start(); } return s; }
  async close(id) { const s = this.sessions.get(id); if (s?.wallet.sending) return { error: 'Wait until your payment has been sent.' }; this.entry(id).open = false; this.file.save(); this.sessions.delete(id); await s?.stop(); return {}; }
  nameProblem(name, id) { const n = String(name ?? '').trim(); return !n ? 'Give the wallet a name.' : n.length > 40 ? 'That name is too long.' : this.list.some((w) => w.id !== id && w.name.toLowerCase() === n.toLowerCase()) ? 'You already have a wallet with that name.' : ''; }
  rename(id, name) { const error = this.nameProblem(name, id); if (error) return { error }; this.entry(id).name = name.trim(); this.file.save(); return {}; }
  add({ name, phrase, mode, restore }) {
    const error = this.nameProblem(name); if (error) return { error };
    const id = randomUUID(), dir = path.join(this.options.home, 'wallets', id); Runner.writeSeed(dir, phrase);
    const data = new Store(path.join(dir, 'wallet-data.json')); data.data = { connection: { mode: mode === 'public' ? 'public' : 'bitwindow' }, ...(restore ? { restore: 'addresses' } : {}) }; data.save();
    this.list.push({ id, name: name.trim(), kind: 'app', open: true, created: Math.floor(Date.now() / 1000) }); this.file.save(); this.open(id); return { id };
  }
  sending() { return [...this.sessions.values()].some((s) => s.wallet.sending); }
  stopAll() { return Promise.all([...this.sessions.values()].map((s) => s.stop())); }
}
module.exports = { Wallets, Session, status, say, checkAddresses, PUBLIC };
