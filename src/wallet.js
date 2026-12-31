// Collects everything the screens need from the node, and remembers labels and dates between runs.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { arrivals, build, txidsOf, opKey, opTxid, opType, inputOp } = require('./history');
const { plan, linkRisk, newSpelling, oldSpelling, buildPublic, txidOf, rewardId, idOfText } = require('./spend');

const DEPOSIT_WAIT = 50, REWARD_WAIT = 50, PRIVATE_WAIT = 3; // blocks before a coin can be spent, as the zSide node counts them

const labels = require('./labels');

class Store {
  constructor(file) { this.file = file; try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.data = {}; } }
  get(k, d) { return (this.data[k] ??= d); }
  save() { if (this.instead) return this.instead(); fs.mkdirSync(path.dirname(this.file), { recursive: true }); const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 }); fs.renameSync(tmp, this.file); this.after?.(); }
}

class Wallet {
  constructor(node, store, network = 'mainnet') { this.node = node; this.store = store; this.network = network; this.last = null; this.plans = new Map(); this.sending = false; this.heights = new Map(); this.catchingUp = false; this.blocks = new Map(); this.chain = []; this.txCache = new Map(); this.lastDiff = null; }

  // Follows the chain back from its tip until it meets blocks already known. Handles reorganised blocks too.
  async syncBlocks() {
    const tip = await this.node.rpc('get_best_sidechain_block_hash');
    if (!tip || this.chain.at(-1) === tip) return;
    const fresh = []; let h = tip;
    while (h && !this.blocks.has(h)) { const b = await this.node.rpc('get_block', h); this.blocks.set(h, { reward: rewardId(b.header) }); fresh.push(h); h = b.header.prev_side_hash; }
    this.chain = [...this.chain.slice(0, h ? this.chain.indexOf(h) + 1 : 0), ...fresh.reverse()];
    for (const k of this.blocks.keys()) if (!this.chain.includes(k)) this.blocks.delete(k);
    this.heights = new Map(this.chain.map((x, i) => [x, i]));
  }

  // zSide blocks carry no date, so the date comes from the eCash block that confirmed them
  async timeOf(hash) {
    const times = this.store.get('blockTimes', {});
    if (!times[hash]) {
      for (const main of await this.node.rpc('get_bmm_inclusions', hash)) {
        try { const r = await this.node.enforcer('GetBlockHeaderInfo', { blockHash: { hex: main } }); const i = r.headerInfos?.[0]; if (i) { times[hash] = Number(i.timestamp); break; } } catch { /* not in the enforcer's chain */ }
      }
    }
    return times[hash] ?? null;
  }

  async deposits(ids) {
    const known = this.store.get('deposits', {});
    if (ids.some((id) => !known[id])) {
      const tip = (await this.node.enforcer('GetChainTip', {})).blockHeaderInfo.blockHash.hex;
      const d = await this.node.enforcer('GetTwoWayPegData', { sidechainId: 98, endBlockHash: { hex: tip } });
      for (const b of d.blocks || []) for (const e of b.blockInfo?.events || []) if (e.deposit) { const id = e.deposit.outpoint.txid.hex; if (ids.includes(id)) known[id] = { time: Number(b.blockHeaderInfo.timestamp), height: b.blockHeaderInfo.height }; }
    }
    return known;
  }

  async fetchTx(id) {
    const c = this.txCache.get(id);
    if (c && this.heights.has(c.block)) return c;
    const r = await this.node.rpc('get_transaction', id);
    if (!r) return null;
    const t = { tx: r.tx, block: r.block_hash };
    if (r.block_hash) this.txCache.set(id, t);
    return t;
  }

  async snapshot() {
    const { rpc } = this.node;
    await this.syncBlocks();
    labels.respell(this.store.get('labels', {})); for (const s of this.store.get('sent', [])) if (s.to) s.to = newSpelling(s.to);
    const [publicAddrs, privateList, noteList, balance, listed, unconfirmedUtxos, unconfirmedStxos] = await Promise.all(['get_transparent_wallet_addresses', 'get_shielded_wallet_addresses', 'get_wallet_orchard_notes', 'balance', 'get_wallet_utxos', 'get_wallet_utxos_unconfirmed', 'get_wallet_stxos_unconfirmed'].map((m) => rpc(m)));
    const [utxos, stxos] = await Promise.all([rpc('get_utxos', publicAddrs), rpc('get_stxos', publicAddrs)]);

    const privateAddrs = privateList.map(newSpelling), notes = noteList.map((n) => ({ ...n, recipient: newSpelling(n.recipient) }));
    const sent = await this.sentPayments();
    // The node does not know that coins in a payment built by this app are taken until it is in a block, so note that here
    const waiting = sent.filter((s) => s.tx && s.height === null), taken = new Map();
    for (const s of waiting) {
      s.tx.inputs.forEach(([op], vin) => { const u = utxos.find((x) => opKey(x.outpoint) === opKey(op)); taken.set(opKey(op), u); if (u) unconfirmedStxos.push({ output: u, inpoint: { Regular: { txid: s.txid, vin } } }); });
      s.tx.outputs.forEach((output, vout) => { if (!output.content.Withdrawal && publicAddrs.includes(output.address)) unconfirmedUtxos.push({ outpoint: { Regular: { txid: s.txid, vout } }, output }); });
    }

    // The node does not report payments that others are sending to this wallet until they are in a block, so look for them here
    const txs = {}, parents = {}, known = new Set([...utxos, ...stxos, ...unconfirmedUtxos].map((u) => opKey(u.outpoint))), mine = new Set(publicAddrs), coming = {};
    for (const { id, tx } of this.waitingPayments()) tx.outputs.forEach((output, vout) => { const outpoint = { Regular: { txid: id, vout } }; if (mine.has(output.address) && !output.content.Withdrawal && !known.has(opKey(outpoint))) { unconfirmedUtxos.push({ outpoint, output }); coming[id] = tx; } });
    const own = new Set([...utxos, ...stxos].map((u) => opKey(u.outpoint)));
    for (const id of txidsOf({ utxos, stxos, unconfirmedUtxos, unconfirmedStxos })) {
      const t = (coming[id] ? { tx: coming[id], block: null } : await this.fetchTx(id)) || (waiting.some((s) => s.txid === id) ? { tx: sent.find((s) => s.txid === id).tx, block: null } : null); if (!t) continue;
      const height = t.block ? this.heights.get(t.block) ?? null : null;
      txs[id] = { tx: t.tx, height, time: height === null ? null : await this.timeOf(t.block) };
      for (const i of t.tx.inputs) { const op = inputOp(i); if (opType(op) === 'Regular' && !own.has(opKey(op))) { const p = await this.fetchTx(op.Regular.txid); if (p) parents[opKey(op)] = p.tx.outputs[op.Regular.vout]; } }
    }
    const all = [...utxos, ...stxos], depositIds = all.filter((u) => opType(u.outpoint) === 'Deposit').map((u) => opTxid(u.outpoint));
    const deposits = depositIds.length ? await this.deposits(depositIds) : {}, coinbases = {};
    for (const u of all) if (opType(u.outpoint) === 'Coinbase') { const h = this.chain.find((x) => this.blocks.get(x).reward === opTxid(u.outpoint)); if (h) coinbases[opTxid(u.outpoint)] = { height: this.heights.get(h), time: await this.timeOf(h) }; }

    const events = this.store.get('privateEvents', []), input = { publicAddrs, privateAddrs, utxos, stxos, unconfirmedUtxos, unconfirmedStxos, notes, txs, deposits, coinbases, parents, sent };
    this.splitEvents(events, notes);
    let view = build({ ...input, privateEvents: events });
    // A change in the private balance that no public data explains is kept as its own row, once two checks agree on it
    if (this.catchingUp) this.lastDiff = null;
    const diff = balance.total_shielded_sats - view.privateBook, tip = this.chain.at(-1), settled = !unconfirmedUtxos.length && !unconfirmedStxos.length && !sent.some((s) => s.height === null);
    if (diff && settled && !this.catchingUp && this.lastDiff === diff + tip) { const now = this.store.get('seen', false) || diff < 0; this.noteChange(events, notes, diff, now); view = build({ ...input, privateEvents: events }); this.lastDiff = null; } else this.lastDiff = diff ? diff + tip : null;
    if (!diff && !this.catchingUp) { this.store.data.seen = true; if (settled) this.store.data.even = this.chain.length; }
    this.store.save();

    // Private coins on their way: newly made private, or change from a private payment that is not in a block yet
    const onWay = view.txs.filter((r) => r.wait && r.type.includes('Private')), back = balance.total_shielded_sats - notes.reduce((s, n) => s + n.value_sats, 0) + onWay.reduce((s, r) => s + (r.type === 'Private' ? r.value : r.type === 'Public → Private' ? r.amount : -(r.amount + r.fee)), 0);
    if (onWay.length && back > 0) view.coins.push({ key: 'OnTheWay', type: 'Private', value: back, addr: 'On the way to you', output: null, tx: null, time: null, wait: true, change: true });

    const listedKeys = new Set(listed.map((u) => opKey(u.outpoint))), spending = new Set(unconfirmedStxos.map((s) => opKey(s.output.outpoint)));
    const missing = utxos.filter((u) => !u.output.content.Withdrawal && !listedKeys.has(opKey(u.outpoint)) && !spending.has(opKey(u.outpoint)));
    await this.markReady(view.coins, { listedKeys, deposits, coinbases });
    await this.linkPrivate(view);
    const locked = listed.filter((u) => taken.has(opKey(u.outpoint))).map((u) => ({ key: opKey(u.outpoint), value: u.output.content.Value, locked: true }));
    const seen = new Set(this.store.get('labelSeen', [])); labels.arrive(this.store.get('labels', {}), view, seen); this.store.data.labelSeen = [...seen];
    this.store.save();
    return this.last = { ...view, labels: this.store.get('labels', {}), locked, lost: this.store.get('sent', []).filter((s) => (s.lost || s.gone) && !s.hide).length, height: this.chain.length, missing: { count: missing.length, value: missing.reduce((a, u) => a + u.output.content.Value, 0) }, nodeBalance: balance, addressCount: publicAddrs.length, privateCount: privateAddrs.length };
  }

  // Private coins with the number of blocks there were when Veil first saw them
  newNotes(notes, test) { const seen = this.store.get('privateSeen', {}); return notes.map((n) => ({ key: 'Note:' + n.nullifier, value: n.value_sats })).filter((n) => seen[n.key] !== undefined && test(seen[n.key])).sort((a, b) => (a.key < b.key ? -1 : 1)); }

  // Writes down a change in the private balance: one row for each coin that arrived, or a single row if that cannot be told
  noteChange(events, notes, delta, now) {
    const even = this.store.data.even, used = new Set(events.map((e) => e.note)), base = { height: now ? this.chain.length - 1 : null, time: now ? Math.floor(Date.now() / 1000) : 0 };
    const hit = now ? arrivals(delta, this.newNotes(notes, (n) => (even === undefined ? n === this.chain.length : n > even)).filter((n) => !used.has(n.key))) : null; let id = Math.max(0, ...events.map((e) => e.id));
    if (hit) for (const c of hit.coins) events.push({ id: ++id, delta: c.value, ...base, ...(hit.exact ? { note: c.key } : {}), one: true });
    else events.push({ id: ++id, delta, ...base, one: true, ...(now && delta > 0 ? { unsure: true } : {}) });
  }

  // Up to version 0.5.11, private payments that arrived together were kept as one row. Splits those rows, with their labels.
  splitEvents(events, notes) {
    const names = this.store.get('labels', {});
    for (const e of events.filter((x) => !x.one && x.delta > 0 && x.height !== null)) {
      const used = new Set(events.map((x) => x.note)), hit = arrivals(e.delta, this.newNotes(notes, (n) => n === e.height + 1).filter((n) => !used.has(n.key)));
      e.one = true; if (!hit || hit.coins.length < 2) continue;
      const old = names['tx:private-' + e.id], seen = this.store.get('labelSeen', []); let id = Math.max(...events.map((x) => x.id)); delete names['tx:private-' + e.id];
      hit.coins.forEach((c, n) => {
        const row = n ? { ...e, id: ++id } : e; row.delta = c.value; if (hit.exact) row.note = c.key; if (n) events.push(row);
        const label = (hit.exact && names['coin:' + c.key]) || old; if (label) names['tx:private-' + row.id] = label; if (n) seen.push('private-' + row.id);
      });
    }
  }

  // The node does not say which transaction a private coin came from. A private coin that no payment explains is change:
  // it came back from the latest private payment (or making coins public) before Veil first saw it. Other private coins
  // get the date of the block in which Veil first saw them.
  async linkPrivate(view) {
    const seenAt = this.store.get('privateSeen', {}), used = new Set(view.coins.map((c) => c.tx).filter((x) => x !== null));
    const spends = view.txs.filter((r) => !r.wait && r.height !== null && !r.id.startsWith('private-') && ((r.type === 'Private' && r.value < 0) || r.type === 'Private \u2192 Public')).sort((a, b) => a.height - b.height);
    const loose = view.coins.filter((c) => c.type === 'Private' && c.tx === null && !c.wait && seenAt[c.key]).sort((a, b) => seenAt[a.key] - seenAt[b.key]);
    for (const c of loose) {
      const tip = seenAt[c.key] - 1, r = spends.filter((x) => x.height <= tip && !used.has(x.i)).at(-1);
      if (r) { used.add(r.i); c.tx = r.i; c.output = r.id + ':private'; c.time = r.time; c.change = true; }
      else if (this.chain[tip]) c.time = await this.timeOf(this.chain[tip]);
    }
  }

  // Says which coins can be spent now, and why the others cannot
  async markReady(coins, { listedKeys, deposits, coinbases }) {
    const height = this.chain.length, seen = this.store.get('privateSeen', {}), first = !this.store.get('privateSeenStarted', false);
    let main = null; if (coins.some((c) => c.op && opType(c.op) === 'Deposit')) try { main = (await this.node.enforcer('GetChainTip', {})).blockHeaderInfo.height; } catch { /* enforcer is away */ }
    const left = (n, what) => `Can be spent after ${n} more ${what} block${n === 1 ? '' : 's'}`;
    for (const c of coins) {
      let why = '';
      if (c.wait) why = 'Not in a block yet';
      else if (c.type === 'Private') { seen[c.key] ??= first ? 0 : height; const n = PRIVATE_WAIT - (height - seen[c.key]); if (n > 0) why = left(n, 'zSide'); }
      else if (!listedKeys.has(c.key)) why = 'The zSide node has not added this coin yet';
      else if (!c.value) why = 'This coin is empty';
      else if (opType(c.op) === 'Deposit') { const d = deposits[opTxid(c.op)], n = main && d ? DEPOSIT_WAIT - (main - d.height) : null; if (n === null) why = 'Waiting for the eCash connection'; else if (n > 0) why = left(n, 'eCash'); }
      else if (opType(c.op) === 'Coinbase') { const d = coinbases[opTxid(c.op)], n = d ? REWARD_WAIT - (height - d.height) : null; if (n === null) why = 'Mining reward, not ready yet'; else if (n > 0) why = left(n, 'zSide'); }
      c.ready = !why; c.why = why;
    }
    const live = new Set(coins.map((c) => c.key)); for (const k of Object.keys(seen)) if (!live.has(k)) delete seen[k];
    this.store.data.privateSeenStarted = true;
  }

  // Payments made with this app, with the block each one is in
  async sentPayments() {
    const list = this.store.get('sent', []), out = [];
    for (const s of list) {
      if (s.lost) continue;
      let t = await this.fetchTx(s.txid);
      // The node forgot it: hand over the same signed payment again. It can never pay twice.
      if (!t && s.signed && !this.sending) try { await this.node.spend('submit_transaction', s.signed); t = { block: null }; } catch (e) { if (e.refused) { s.lost = true; continue; } t = { block: null }; }
      if (!t && !s.signed) { s.gone = true; continue; }
      delete s.gone;
      const height = t?.block ? this.heights.get(t.block) ?? null : null;
      if (height !== null && s.signed) { delete s.signed; delete s.tx; }
      out.push({ ...s, height, time: height === null ? null : (await this.timeOf(t.block)) ?? s.time });
    }
    return out;
  }

  // Payments waiting for the next block. Listing them takes the node about a second, so it is done in the background now and then.
  waitingPayments() {
    const tip = this.chain.at(-1), p = this.pool;
    if (!this.catchingUp && !this.listing && (!p || p.tip !== tip || Date.now() - p.at > 15000)) {
      this.listing = true;
      this.node.rpc('get_block_template').then((r) => {
        // The ID of a payment with a private part is only known here once it is in a block
        const list = r.block.body.transactions.map((tx) => ({ tx, id: tx.orchard_bundle ? 'pending-' + idOfText(JSON.stringify(tx)) : txidOf(tx, this.network) })); this.pool = { tip, at: Date.now(), list };
      }).catch(() => { this.pool = { tip, at: Date.now(), list: [] }; }).finally(() => { this.listing = false; });
    }
    return p && p.tip === tip ? p.list : [];
  }

  hideLost() { for (const s of this.store.get('sent', [])) if (s.lost || s.gone) s.hide = true; this.store.save(); }

  preview(kind, args) { if (!this.last) throw new Error('not running'); return plan(kind, args, this.last, this.network); }

  // Fixes every detail of a payment for the review page. Nothing is sent yet.
  async prepare(kind, args, fresh = () => this.snapshot()) {
    const s = await fresh(); if (s.error) throw new Error(s.error);
    const p = plan(kind, args, s, this.network); this.plans.clear();
    if (p.error) return p;
    const risk = kind === 'unshield' && linkRisk(p.amount, p.fee, p.avail, s.txs); if (risk) p.warnings.push(risk);
    const id = randomUUID(); this.plans.set(id, p); return { ...p, id };
  }

  // Sends exactly what was reviewed. Each review can be used once.
  async confirm(id) {
    const p = this.plans.get(id); if (!p || this.sending) return { error: 'This payment was already used. Start again.' };
    this.plans.clear(); this.sending = true;
    const { rpc, spend } = this.node, time = Math.floor(Date.now() / 1000), list = this.store.get('sent', []);
    const note = (s) => { list.push({ time, amount: p.amount, fee: p.fee, to: p.to, ...s }); if (p.label) this.store.get('labels', {})['tx:' + s.txid] = p.label; this.store.save(); };
    try {
      if (p.usesPrivate || p.kind === 'shield') {
        const [method, params, kind] = p.kind === 'send' ? ['create_shielded_transfer', [oldSpelling(p.to), p.amount, p.fee], 'private'] : [p.kind === 'shield' ? 'create_shield' : 'create_unshield', [p.amount, p.fee], p.kind];
        const txid = await spend(method, ...params); note({ txid, kind }); return { txid };
      }
      const changeAddress = p.change ? await rpc('get_new_transparent_address') : null;
      // zSide 0.19.3 reads value and main_fee here, although it documents value_sats and main_fee_sats. Send both.
      const outputs = p.kind === 'withdraw' ? [{ address: await rpc('get_new_transparent_address'), content: { Withdrawal: { value_sats: p.amount, main_fee_sats: p.mainFee, value: p.amount, main_fee: p.mainFee, main_address: p.to } } }] : [{ address: p.to, content: { Value: p.amount } }];
      const tx = buildPublic({ coins: p.coins, outputs, fee: p.fee, changeAddress, network: this.network }), txid = txidOf(tx, this.network);
      const signed = await spend('sign_transaction', tx, false);
      if (txidOf(signed.transaction, this.network) !== txid) throw Object.assign(new Error('The node signed something else. Nothing was sent.'), { refused: true });
      note({ txid, kind: p.kind, tx, signed }); // written down first, so a crash cannot lose track of it
      try { await spend('submit_transaction', signed); } catch (e) { if (e.refused) { list.splice(list.findIndex((s) => s.txid === txid), 1); delete this.store.get('labels', {})['tx:' + txid]; this.store.save(); } throw e; }
      return { txid };
    } catch (e) { return { error: explain(e, p) }; } finally { this.sending = false; }
  }

  // Coins can sit on addresses this wallet has not generated yet, for example after it was restored.
  // Adds 20 public addresses at a time and looks at the chain, until enough batches in a row have never been used.
  async lookForCoins(limit = 10, empty = 1) {
    const { rpc } = this.node; let found = 0, added = 0, quiet = 0;
    for (let round = 0; round < limit; round++) {
      const batch = []; for (let i = 0; i < 20; i++) batch.push(await rpc('get_new_transparent_address'));
      added += 20;
      const [u, s] = await Promise.all([rpc('get_utxos', batch), rpc('get_stxos', batch)]);
      found += u.length; quiet = u.length || s.length ? 0 : quiet + 1; if (quiet >= empty) break;
    }
    return { found, added };
  }
}

function explain(e, p) {
  const m = String(e.message);
  if (!e.refused) return 'The zSide node did not answer, so this payment may or may not have gone out. Check Transactions before you try again.';
  if (/not enough funds/i.test(m)) return p.usesPrivate ? 'Nothing was sent. Your private coins are not ready yet: they can be spent 3 zSide blocks after they arrive, and change from a private payment has to wait too.' : 'Nothing was sent. The zSide node says there are not enough coins ready to spend.';
  if (/already spent/i.test(m)) return 'Nothing was sent. One of these coins is already used by another payment that is waiting for a block.';
  return 'Nothing was sent. The zSide node said: ' + m.slice(0, 300);
}

module.exports = { Wallet, Store };
