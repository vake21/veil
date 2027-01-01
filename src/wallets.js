// The list of wallets. Each one is a tab. A wallet of this app is one encrypted file; while it is in use, its
// contents are unpacked in this app's own folder, because the zSide node can only work with unencrypted keys.
'use strict';
const dns = require('dns').promises;
const fs = require('node:fs'), path = require('node:path'), { randomUUID } = require('node:crypto');
const { connect } = require('./node'), { Wallet, Store } = require('./wallet'), { Runner } = require('./runner'), { Engine } = require('./engine'), vault = require('./vault'), phrases = require('./phrase'), passwords = require('./password');

// zSide servers a wallet's own node can sync from. The node always also contacts zSide's built-in seed peers,
// which include the original server; choosing the eCash Meter server adds a second, always-on one.
const SERVERS = [
  { id: 'ecashmeter', label: 'eCash Meter server', addr: 'zside.ecashmeter.com:4098' },
  { id: 'original', label: 'Original zSide server', addr: '89.167.45.85:4098', builtIn: true },
];
const LOCAL = 'http://127.0.0.1:50051', PUBLIC = 'https://seed.ecash.eu.com/enforcer', ZSIDE = 'http://127.0.0.1:6098', NOWHERE = 'http://127.0.0.1:9';
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), DATA = 'wallet-data.json', KEYS = 'wallet.mdb/data.mdb', SEED = 'first-start', KEPT = 'kept.json';
// The recovery phrase, to show it again. It only exists inside the encrypted file and is never unpacked: readFiles and writeFiles leave it out.
const WORDS = 'recovery-phrase';
const isLocal = (u) => ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
// The zSide node holds the keys and has no password, so it must be on this computer. An enforcer elsewhere has to use an encrypted address.
function checkAddresses({ zside, enforcer }) {
  let z, e; try { z = new URL(zside); e = new URL(enforcer); } catch { throw new Error('That is not a valid address.'); }
  if (z.protocol !== 'http:' || !isLocal(z)) throw new Error('The zSide node holds your keys, so it has to run on this computer.');
  if (!(e.protocol === 'https:' || (e.protocol === 'http:' && isLocal(e)))) throw new Error('An enforcer on another computer needs an https address.');
}
const readFiles = (dir) => Object.fromEntries([DATA, KEYS, SEED].filter((n) => fs.existsSync(path.join(dir, n))).map((n) => [n, fs.readFileSync(path.join(dir, n))]));
const writeFiles = (dir, files) => { for (const n of [DATA, KEYS, SEED]) if (files[n]) { fs.mkdirSync(path.dirname(path.join(dir, n)), { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(dir, n), files[n], { mode: 0o600 }); } };

class Session {
  constructor(entry, owner, key) {
    this.entry = entry; this.owner = owner; this.network = owner.options.network; this.own = entry.kind === 'app'; this.busy = null; this.key = key; this.move = { height: -1, at: 0 };
    this.work = path.join(owner.options.home, 'open', entry.id);
    this.store = new Store(this.own ? path.join(this.work, DATA) : path.join(owner.options.home, DATA));
    if (this.own) { const files = fs.existsSync(this.work) ? readFiles(this.work) : vault.load(entry.file, key); this.store.data = JSON.parse(files[DATA] || '{}'); this.store.instead = () => this.saveData(); }
    this.zside = this.own ? NOWHERE : this.addresses().zside; this.wallet = new Wallet(connect({ zside: this.zside, enforcer: this.addresses().enforcer }), this.store, this.network);
  }
  config() { return { mode: 'bitwindow', zside: ZSIDE, enforcer: LOCAL, ...(this.own ? this.owner.file.get('connection', {}) : this.store.get('connection', {})) }; }
  addresses() { return this.owner.addresses(this.config()); }
  attach(zside) { this.zside = zside; this.wallet.node = connect({ zside, enforcer: this.addresses().enforcer }); if (zside !== NOWHERE) this.owner.options.onLive?.(this.entry.id); }
  get active() { return !this.own || (this.owner.engine.now === this && this.zside !== NOWHERE); }

  // --- The wallet file ---
  // Only called while the node is stopped or works for another wallet
  unpack() {
    const fresh = !fs.existsSync(this.work); let saved = null; try { saved = vault.load(this.entry.file, this.key); } catch (e) { if (fresh) throw e; }
    if (fresh) { const tmp = this.work + '.new'; fs.rmSync(tmp, { recursive: true, force: true }); writeFiles(tmp, saved); fs.renameSync(tmp, this.work); }
    // data.open: this file was saved while the wallet was in use, so its keys folder only knows the blocks up to that height
    const d = this.store.data; if (fresh && d.open) { d.height = d.open.height; d.mend = true; }
    d.open = { height: (fresh ? d.height : d.open?.height) || 0 };
    this.base = saved && (saved[KEYS] || saved[SEED]) ? saved : null; this.kept = null; this.paid = null;
    this.leaving = false; this.store.instead = null; this.store.after = () => this.keepSoon(); this.store.save(); this.since = 0; this.move = { height: -1, at: 0 };
  }
  // While a wallet is in use, its labels, payments and history also go into its encrypted file, so that the unpacked copy
  // can be thrown away after a crash. The keys folder cannot be copied while the node uses it, so the file keeps the one it had.
  // A payment is saved at once, before it is sent. Anything else follows within a second.
  keepSoon() { if ((this.store.data.sent || []).length !== this.paid) return this.keep(); this.keeping ??= setTimeout(() => this.keep(), 1000); }
  keep() {
    clearTimeout(this.keeping); this.keeping = null; if (!this.base) return; const data = JSON.stringify(this.store.data); if (data === this.kept) return;
    const mark = path.join(this.work, KEPT), { file, id } = this.entry;
    try {
      if (vault.idOf(file) !== id) throw new Error('Another wallet is in that file now.');
      vault.save(file, id, this.key, { ...this.base, [DATA]: Buffer.from(data) }); fs.writeFileSync(mark, JSON.stringify({ file, print: vault.print(file) }), { mode: 0o600 }); this.kept = data; this.paid = (this.store.data.sent || []).length;
    } catch { fs.rmSync(mark, { force: true }); } // without the mark, the unpacked copy is not thrown away
  }
  // Waits for a payment or a look at the wallet to finish, and starts no new look meanwhile
  async idle() { this.leaving = true; while (this.wallet.sending || this.busy || this.looking) await wait(30); }
  detach() { this.attach(NOWHERE); this.wallet.plans.clear(); }
  // Encrypts the wallet into its file, and only then removes the unpacked copy
  async lockAway() { this.store.after = null; clearTimeout(this.keeping); this.keeping = null; delete this.store.data.open; this.store.save(); vault.save(this.entry.file, this.entry.id, this.key, { ...readFiles(this.work), ...this.keptWords() }); this.store.instead = () => this.saveData(); const gone = this.work + '.old'; fs.rmSync(gone, { recursive: true, force: true }); fs.renameSync(this.work, gone); fs.rmSync(gone, { recursive: true, force: true }); }
  keptWords() { let f = this.base; if (!f) try { f = vault.load(this.entry.file, this.key); } catch { /* cannot be read */ } return f?.[WORDS] ? { [WORDS]: f[WORDS] } : {}; }
  // The recovery phrase, for whoever knows the password. Wallets from before 0.5.32 do not have it in their file.
  async words(password) {
    if (!this.own) return { error: 'BitWindow keeps the recovery phrase of this wallet.' };
    let f; try { f = (await vault.open(this.entry.file, password)).files; } catch (e) { return { error: e.message }; }
    return f[WORDS] ? { words: f[WORDS].toString().split(' ') } : { missing: true };
  }
  // Adds the phrase to an older wallet, if it is the one its keys were made from
  async addWords(password, text) {
    if (!this.own) return { error: 'BitWindow keeps the recovery phrase of this wallet.' };
    const error = phrases.problem(text), words = phrases.clean(text); if (error) return { error };
    let f; try { f = (await vault.open(this.entry.file, password)).files; } catch (e) { return { error: e.message }; }
    if (!(f[KEYS] ? f[KEYS].includes(phrases.seed(words)) : f[SEED]?.toString() === words)) return { error: 'These words belong to a different wallet.' };
    vault.save(this.entry.file, this.entry.id, this.key, { ...vault.load(this.entry.file, this.key), [WORDS]: Buffer.from(words) });
    if (this.base) this.base = { ...this.base, [WORDS]: Buffer.from(words) }; if (this.store.after) { this.kept = null; this.keep(); } return { words: words.split(' ') };
  }
  // A label typed just before switching tabs
  saveData() { const data = Buffer.from(JSON.stringify(this.store.data)); if (fs.existsSync(this.work)) return fs.writeFileSync(path.join(this.work, DATA), data, { mode: 0o600 }); vault.save(this.entry.file, this.entry.id, this.key, { ...vault.load(this.entry.file, this.key), [DATA]: data }); }
  async changePassword(now, next, again) {
    try { await vault.open(this.entry.file, now); } catch (e) { return { error: e.message }; }
    const error = passwords.problem(next, again, this.entry.name); if (error) return { error };
    const key = await vault.newKey(next); vault.save(this.entry.file, this.entry.id, key, vault.load(this.entry.file, this.key)); this.key = key; if (this.store.after) { this.kept = null; this.keep(); } return {};
  }

  // Why this wallet cannot be shown right now, and what to do about it
  help(hasData) {
    if (!this.own) return hasData ? 'Lost the connection to your zSide node. Showing what was last known.' : 'Your zSide node is not running. Open BitWindow and start zSide, and this wallet will connect by itself.';
    const mode = this.config().mode, r = this.owner.engine.runner;
    if (r.why === 'enforcer') return mode === 'bitwindow' ? 'Cannot reach eCash through BitWindow. Open BitWindow, and this wallet will connect by itself. Or use the public server, which can see your internet address, but not your keys, addresses or balance.' : mode === 'public' ? 'Cannot reach the public eCash server. Check your internet connection. This wallet keeps trying.' : 'Cannot reach your enforcer. Check its address in Settings. This wallet keeps trying.';
    if (r.fails > 2) return 'The zSide node keeps stopping. It said: ' + (r.tail || 'nothing').trim().split('\n').pop().slice(0, 200);
    return '';
  }
  // Keeps 20 unused addresses of each kind ready. A new wallet starts with none.
  async topUp(s) {
    let added = 0;
    for (const [type, method] of [['Public', 'get_new_transparent_address'], ['Private', 'get_new_shielded_address']]) for (let n = s.addrs.filter((a) => a.type === type && !a.count).length; n < 20; n++, added++) await this.wallet.node.rpc(method);
    return added > 0;
  }
  // The first start fetches every eCash block header, and the node only saves them once it has them all
  preparing() {
    const { runner, height } = this.owner.engine; if (height) return `Catching up with zSide: ${height.toLocaleString('en-US')} blocks so far.`;
    const p = runner.progress, far = p && p.all > 1000 ? Math.floor(100 * (1 - p.left / p.all)) : null;
    return `Getting the blockchain, which all your wallets share${far === null ? '' : ': ' + far + '% of the eCash block headers'}. This takes ${this.config().mode === 'public' ? 'about 5 minutes with the public server' : 'a minute or two'}, only the first time. Keep the app open, or it has to start over.`;
  }
  // New blocks still pouring in means the node has not caught up yet
  catchingUp(height) { const now = Date.now(), was = this.move; if (height !== was.height) this.move = { height, at: now, jump: was.height >= 0 && (height - was.height > 2 || (was.jump && now - was.at < 15000)) }; return height === 0 || (this.move.jump && now - this.move.at < 15000); }

  snapshot() { if (this.leaving && this.own) return Promise.resolve({ waiting: 'Updating\u2026' }); return (this.busy ??= this.look().finally(() => { this.busy = null; })); }
  // Whether to offer the public server: the user decides, because that server sees their internet address
  get stuck() { return this.own && this.owner.engine.runner.why === 'enforcer' && this.config().mode !== 'public'; }
  async look() {
    const w = this.wallet, e = this.owner.engine;
    if (this.trouble) return { error: 'file', help: this.trouble };
    if (!this.active) { const help = e.runner.why || e.runner.fails ? this.help() : ''; return help && e.target === this && !e.now ? { error: 'not running', help, offer: this.stuck } : { waiting: e.note || (!e.ready && e.target === this ? this.preparing() : 'Updating\u2026') }; }
    try {
      if (!this.own) return { ...(await w.snapshot()), syncing: '' };
      let height = await w.node.rpc('getblockcount'); Runner.seedTaken(this.work); e.runner.why = ''; e.runner.fails = 0;
      if (this.store.get('restore', '')) { await this.restore(); height = await w.node.rpc('getblockcount'); }
      if (this.store.get('mend', false)) { await this.mend(); height = await w.node.rpc('getblockcount'); }
      // After opening, the node still has to read the blocks this wallet has not seen. Until then its numbers are old.
      if (!this.since) { this.since = Date.now(); const behind = Math.max(0, height - this.store.get('height', 0)); this.reading = this.since + (behind ? 300 + 20 * behind : 0); }
      const catching = this.catchingUp(height); w.catchingUp = catching || Date.now() < Math.max(this.reading, this.since) + 3000;
      let s = await w.snapshot(); if (await this.topUp(s)) { s = await w.snapshot(); this.reading = Date.now(); } // a new address is only given out once the reading is done
      const reading = Date.now() < this.reading;
      if (!catching && !reading) this.store.data.height = height;
      this.store.data.made = [s.addressCount, s.privateCount]; this.store.save();
      if (this.entry.old && !w.catchingUp && s.addrs.length) this.owner.dropOld(this.entry);
      return { ...s, syncing: catching ? `Catching up with zSide: ${height.toLocaleString('en-US')} blocks so far. Your balance may be incomplete until it is done.` : reading ? 'Updating\u2026' : '' };
    } catch (x) {
      const why = say(x); if (this.own && e.runner.fails > 1 && e.runner.why === 'stopped' && !this.refetched) { this.refetched = true; setImmediate(() => e.refetch()); return { waiting: 'Getting blocks this wallet needs\u2026' }; }
      if (why === 'slow') return { waiting: 'Reading the blockchain for this wallet\u2026' };
      if (why !== 'not running') return { error: why, help: 'Could not read the wallet: ' + why };
      const help = this.help(!!w.last); return help ? { error: why, help, offer: this.stuck } : { waiting: 'Updating\u2026' };
    }
  }
  // Coins on addresses the wallet has not made yet are invisible to the node, so make plenty and let it look again
  async restore() {
    const { rpc } = this.wallet.node; for (let i = 0; ; i++) try { await rpc('get_new_transparent_address'); break; } catch (e) { if (i > 5) throw e; } // answers once the first reading is done
    for (let i = 0; i < 99; i++) await rpc('get_new_transparent_address'); await this.wallet.lookForCoins(20, 5); await this.again(); delete this.store.data.restore; this.store.save();
  }
  // After a crash the keys folder is an older one, which does not know the addresses made since. Makes them again, and some more
  // for any made in the last moment. The same recovery phrase always gives the same addresses in the same order.
  async mend() {
    const { rpc } = this.wallet.node, made = this.store.get('made', [0, 0]);
    for (const [n, list, method] of [[made[0], 'get_transparent_wallet_addresses', 'get_new_transparent_address'], [made[1], 'get_shielded_wallet_addresses', 'get_new_shielded_address']]) for (let i = (await rpc(list)).length; i < n + 20; i++) await rpc(method);
    await this.again(); delete this.store.data.mend; this.store.save();
  }
  // Restarts the node, which then counts coins on new addresses right away instead of at the next block
  async again() { await this.owner.engine.restart(); for (let i = 0; i < 200; i++) { try { await this.wallet.node.rpc('getblockcount'); await wait(500); return; } catch { await wait(50); } } }
  async lookForCoins() { this.looking = true; try { const r = await this.wallet.lookForCoins(); if (this.own && r.found && !this.wallet.sending) await this.again(); return r; } finally { this.looking = false; } }

  async setConnection(c) {
    if (this.wallet.sending) return { error: 'Wait until your payment has been sent.' };
    const modes = this.own ? ['bitwindow', 'own', 'public'] : ['bitwindow', 'own'], next = { mode: modes.includes(c.mode) ? c.mode : 'bitwindow', zside: this.own ? ZSIDE : String(c.zside), enforcer: String(c.enforcer) };
    if (next.mode === 'own') try { checkAddresses(next); } catch (e) { return { error: e.message }; }
    if (this.own) { this.owner.file.data.connection = { ...next, server: this.owner.server().id }; this.owner.file.save(); this.owner.engine.restart(); }
    else { this.store.data.connection = next; this.store.save(); this.zside = this.addresses().zside; this.wallet = new Wallet(connect(this.addresses()), this.store, this.network); }
    return {};
  }

  // Which zSide server this app's own node syncs from (BitWindow wallets use BitWindow's node)
  servers() { return { list: SERVERS.map(({ id, label, addr }) => ({ id, label, addr })), chosen: this.own ? this.owner.server().id : null }; }
  async setServer(id) {
    if (!this.own) return { error: 'This wallet uses BitWindow\'s own zSide node.' };
    const s = SERVERS.find((x) => x.id === id), was = this.owner.server(); if (!s) return { error: 'Unknown server.' };
    if (this.wallet.sending) return { error: 'Wait until your payment has been sent.' };
    this.owner.file.data.connection = { ...this.owner.file.get('connection', {}), server: s.id }; this.owner.file.save();
    if (!s.builtIn) await this.wallet.node.peer('connect_peer', s.addr).catch(() => {}); // takes effect at once
    else if (!was.builtIn) { await this.wallet.node.peer('forget_peer', was.addr).catch(() => {}); this.owner.engine.restart(); } // a live connection only ends with a restart
    return {};
  }
  // Connects to the server (if not yet) and waits up to 15 seconds for the connection
  async testServer(id) {
    if (!this.own) return { error: 'This wallet uses BitWindow\'s own zSide node.' };
    const s = SERVERS.find((x) => x.id === id) || this.owner.server(), node = this.wallet.node;
    try { await node.peer('list_peers'); } catch { return { ok: false, why: 'Your zSide node is not running yet.' }; }
    // The node lists peers by IP address, so look the name up first
    const [host, port] = [s.addr.slice(0, s.addr.lastIndexOf(':')), s.addr.slice(s.addr.lastIndexOf(':') + 1)];
    let ips; try { ips = new Set([s.addr, ...(await dns.lookup(host, { all: true, family: 4 })).map((a) => a.address + ':' + port)]); } catch { return { ok: false, why: `The name ${host} cannot be found yet.` }; }
    const find = async () => (await node.peer('list_peers')).find((p) => ips.has(p.address));
    let ok = false;
    try { if ((await find())?.status !== 'Connected') await node.peer('connect_peer', s.addr); } catch (e) { if (/already connected/i.test(e.message)) ok = true; }
    for (let i = 0; i < 15 && !ok; i++) { ok = (await find().catch(() => null))?.status === 'Connected'; if (!ok) await wait(1000); }
    if (!s.builtIn && this.owner.server().id !== s.id) await node.peer('forget_peer', s.addr).catch(() => {}); // only a test: not kept as a peer
    return ok ? { ok: true } : { ok: false, why: 'No answer from ' + s.addr + ' within 15 seconds.' };
  }
}

const say = (e) => { const m = String(e?.cause?.code || e?.message || e); return /ECONNREFUSED|fetch failed|ECONNRESET|EPIPE|bad port|EADDRNOTAVAIL|UND_ERR|other side closed|terminated/.test(m) ? 'not running' : /aborted due to timeout/.test(m) ? 'slow' : m; };
async function status(n) {
  const [z, e] = await Promise.allSettled([n.rpc('getblockcount'), n.enforcer('GetChainTip', {})]);
  return { zside: z.status === 'fulfilled' ? { ok: true, height: z.value } : { ok: false, why: say(z.reason) }, enforcer: e.status === 'fulfilled' ? { ok: true, height: e.value.blockHeaderInfo.height } : { ok: false, why: say(e.reason) } };
}

class Wallets {
  // folder: where the wallet files are kept, for the user to see
  constructor(options) {
    this.options = options; const { home } = options; this.file = new Store(path.join(home, 'wallets.json')); this.sessions = new Map();
    this.file.get('wallets', [{ id: 'bitwindow', name: 'BitWindow', kind: 'bitwindow', open: true }]); this.entry('bitwindow').open = true; this.file.save(); // a closed BitWindow tab is back the next time
    for (const x of fs.existsSync(path.join(home, 'open')) ? fs.readdirSync(path.join(home, 'open')) : []) if (/\.(new|old)$/.test(x)) fs.rmSync(path.join(home, 'open', x), { recursive: true, force: true }); // half done when the app was cut off; the wallet file is whole
    const conn = () => ({ mode: 'bitwindow', ...this.file.get('connection', {}) });
    this.engine = new Engine({ ...options, enforcer: () => this.addresses(conn()).enforcer, peers: () => (options.network === 'regtest' ? ['127.0.0.1:24098'] : [...(conn().mode === 'bitwindow' ? ['127.0.0.1:4098'] : []), ...(this.server().builtIn ? [] : [this.server().addr])]) });
  }
  // After a crash: a node may still be running, and the unpacked copy of the wallet in use is still there. It is removed as long as
  // the wallet file is exactly the one that was last saved from it. Otherwise it stays, and is used when the wallet is opened.
  async cleanUp() {
    const dir = path.join(this.options.home, 'open'), left = fs.existsSync(dir) ? fs.readdirSync(dir).filter((id) => fs.existsSync(path.join(dir, id, KEPT))) : []; if (!left.length) return;
    await Runner.clearLeftover(this.options.home);
    for (const id of left) try {
      const work = path.join(dir, id), m = JSON.parse(fs.readFileSync(path.join(work, KEPT), 'utf8')), file = this.list.find((w) => w.id === id)?.file || m.file;
      if (vault.idOf(file) !== id || vault.print(file) !== m.print) continue;
      fs.renameSync(work, work + '.old'); fs.rmSync(work + '.old', { recursive: true, force: true });
    } catch { /* it stays */ }
  }
  server() { const id = this.file.get('connection', {}).server; return SERVERS.find((s) => s.id === id) || SERVERS[0]; }
  addresses(c) { return c.mode === 'own' ? c : { zside: ZSIDE, enforcer: c.mode === 'public' ? this.options.publicServer || PUBLIC : this.options.enforcer || LOCAL }; }
  get list() { return this.file.data.wallets; }
  entry(id) { const e = this.list.find((w) => w.id === id); if (!e) throw new Error('No such wallet'); return e; }
  // open: ready to use.  locked: needs its password.  protect: made by version 0.3, has no password or file yet.
  state(id) { const e = this.entry(id); return e.kind !== 'app' || this.sessions.has(id) ? 'open' : !e.file ? 'protect' : fs.existsSync(e.file) ? 'locked' : 'missing'; }
  session(id) { const e = this.entry(id); let s = this.sessions.get(id); if (!s && e.kind !== 'app') { s = new Session(e, this); this.sessions.set(id, s); } return s; }
  fileFor(name) { return path.join(this.options.folder, name.trim() + vault.EXT); }
  nameProblem(name, file) {
    const n = String(name ?? '').trim(); return !n ? 'Give the wallet a name.' : n.length > 40 ? 'That name is too long.' : /[/:\\\u0000-\u001f]/.test(n) || n.startsWith('.') ? 'A name cannot start with a dot, or contain / \\ or :' : file && fs.existsSync(file) ? 'There is already a wallet with that name in this folder.' : '';
  }
  async unlock(id, password) { const e = this.entry(id); let r; try { r = await vault.open(e.file, password); } catch (x) { return { error: x.message }; } if (r.id !== id) return { error: 'This file now holds a different wallet. Close this tab and open the file again.' }; 
    let key = r.key; if (vault.outdated(key)) try { key = await vault.newKey(password); vault.save(e.file, id, key, r.files); } catch { key = r.key; } // made by an older version: protect it better from now on
    this.sessions.set(id, new Session(e, this, key)); return {};
  }
  async add({ name, phrase, mode, restore, password, again }) {
    const error = this.nameProblem(name, this.fileFor(name)) || passwords.problem(password, again, name); if (error) return { error };
    if (mode) { this.file.data.connection = { mode: mode === 'public' ? 'public' : 'bitwindow' }; }
    const id = randomUUID(), file = this.fileFor(name), key = await vault.newKey(password); vault.save(file, id, key, { [SEED]: Buffer.from(phrase), [WORDS]: Buffer.from(phrase), [DATA]: Buffer.from(JSON.stringify(restore ? { restore: true } : {})) });
    const e = { id, name: name.trim(), kind: 'app', open: true, file }; this.list.push(e); this.file.save(); this.sessions.set(id, new Session(e, this, key)); return { id };
  }
  openFile(file) { const id = vault.idOf(file), had = this.list.find((w) => w.id === id); if (had) { had.open = true; if (!fs.existsSync(had.file)) { had.file = file; had.name = path.basename(file, vault.EXT); this.file.save(); } this.file.save(); return id; } this.list.push({ id, name: path.basename(file, vault.EXT), kind: 'app', open: true, file }); this.file.save(); return id; }
  rename(id, name) {
    const e = this.entry(id); if (name.trim() === e.name) return {}; const file = e.file && path.join(path.dirname(e.file), name.trim() + vault.EXT), error = this.nameProblem(name, file && file.toLowerCase() !== e.file.toLowerCase() && file); if (error) return { error };
    if (file) { fs.renameSync(e.file, file); e.file = file; } e.name = name.trim(); this.file.save(); return {};
  }
  async close(id) {
    const s = this.sessions.get(id), e = this.entry(id); if (s?.wallet.sending) return { error: 'Wait until your payment has been sent.' };
    if (e.kind === 'app' && !e.file) return { error: 'Choose a password for this wallet first.' };
    if (s?.own && (this.engine.now === s || this.engine.target === s)) await this.engine.want(null); this.sessions.delete(id);
    if (e.kind === 'app' && !e.old) this.file.data.wallets = this.list.filter((w) => w !== e); else e.open = false; this.file.save(); return {};
  }

  // A wallet from version 0.3 had its own blockchain and no password. The original is kept until the new one works.
  async protect(id, password, again) {
    const e = this.entry(id), error = passwords.problem(password, again, e.name); if (error) return { error }; if (e.file) return { error: 'This wallet already has a password.' };
    const { home } = this.options, dir = path.join(home, 'wallets', id), data = JSON.parse(fs.readFileSync(path.join(dir, DATA), 'utf8')), shared = path.join(home, 'chain');
    if (!fs.existsSync(path.join(dir, 'wallet', KEYS)) && !fs.existsSync(path.join(dir, SEED))) return { error: 'The keys of this wallet could not be found.' };
    let name = e.name.replace(/[/:\\]/g, '-').replace(/^\.+/, '') || 'Wallet'; for (let i = 2; fs.existsSync(this.fileFor(name)); i++) name = e.name + ' ' + i;
    const files = { ...readFiles(path.join(dir, 'wallet')), [DATA]: Buffer.from(JSON.stringify(data)) }; if (fs.existsSync(path.join(dir, SEED))) files[WORDS] = files[SEED] = fs.readFileSync(path.join(dir, SEED));
    const key = await vault.newKey(password); vault.save(this.fileFor(name), id, key, files);
    await Runner.clearLeftover(dir); if (!fs.existsSync(shared) && fs.existsSync(path.join(dir, 'chain'))) { fs.renameSync(path.join(dir, 'chain'), shared); if (data.seen && !data.restore) fs.writeFileSync(this.engine.readyFile, ''); }
    if (!this.file.data.connection && data.connection) this.file.data.connection = data.connection;
    Object.assign(e, { name, file: this.fileFor(name), old: true }); this.file.save(); this.sessions.set(id, new Session(e, this, key)); return {};
  }
  dropOld(e) { fs.rmSync(path.join(this.options.home, 'wallets', e.id), { recursive: true, force: true }); delete e.old; this.file.save(); }
  sending() { return [...this.sessions.values()].some((s) => s.wallet.sending); }
}
module.exports = { Wallets, Session, status, say, checkAddresses, PUBLIC };
