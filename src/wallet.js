// Collects everything the screens need from the node, and remembers labels and dates between runs.
'use strict';
const fs = require('node:fs'), path = require('node:path');
const { build, txidsOf, opKey, opTxid, opType, inputOp } = require('./history');

class Store {
  constructor(file) { this.file = file; try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { this.data = {}; } }
  get(k, d) { return (this.data[k] ??= d); }
  save() { fs.mkdirSync(path.dirname(this.file), { recursive: true }); const tmp = this.file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 }); fs.renameSync(tmp, this.file); }
}

class Wallet {
  constructor(node, store) { this.node = node; this.store = store; this.blocks = new Map(); this.chain = []; this.txCache = new Map(); this.lastDiff = null; }

  // Follows the chain back from its tip until it meets blocks already known. Handles reorganised blocks too.
  async syncBlocks() {
    const tip = await this.node.rpc('get_best_sidechain_block_hash');
    if (!tip || this.chain.at(-1) === tip) return;
    const fresh = []; let h = tip;
    while (h && !this.blocks.has(h)) { const b = await this.node.rpc('get_block', h); this.blocks.set(h, { coinbase: (b.body.coinbase?.outputs || []).map((o) => JSON.stringify(o)) }); fresh.push(h); h = b.header.prev_side_hash; }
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
    const [publicAddrs, privateAddrs, notes, balance, listed, unconfirmedUtxos, unconfirmedStxos] = await Promise.all(['get_transparent_wallet_addresses', 'get_shielded_wallet_addresses', 'get_wallet_orchard_notes', 'balance', 'get_wallet_utxos', 'get_wallet_utxos_unconfirmed', 'get_wallet_stxos_unconfirmed'].map((m) => rpc(m)));
    const [utxos, stxos] = await Promise.all([rpc('get_utxos', publicAddrs), rpc('get_stxos', publicAddrs)]);

    const txs = {}, parents = {};
    const own = new Set([...utxos, ...stxos].map((u) => opKey(u.outpoint)));
    for (const id of txidsOf({ utxos, stxos, unconfirmedUtxos, unconfirmedStxos })) {
      const t = await this.fetchTx(id); if (!t) continue;
      const height = t.block ? this.heights.get(t.block) ?? null : null;
      txs[id] = { tx: t.tx, height, time: height === null ? null : await this.timeOf(t.block) };
      for (const i of t.tx.inputs) { const op = inputOp(i); if (opType(op) === 'Regular' && !own.has(opKey(op))) { const p = await this.fetchTx(op.Regular.txid); if (p) parents[opKey(op)] = p.tx.outputs[op.Regular.vout]; } }
    }
    const all = [...utxos, ...stxos], depositIds = all.filter((u) => opType(u.outpoint) === 'Deposit').map((u) => opTxid(u.outpoint));
    const deposits = depositIds.length ? await this.deposits(depositIds) : {}, coinbases = {};
    for (const u of all) if (opType(u.outpoint) === 'Coinbase') { const out = JSON.stringify(u.output.output || u.output), h = this.chain.find((x) => this.blocks.get(x).coinbase.includes(out)); if (h) coinbases[opTxid(u.outpoint)] = { height: this.heights.get(h), time: await this.timeOf(h) }; }

    const events = this.store.get('privateEvents', []), input = { publicAddrs, privateAddrs, utxos, stxos, unconfirmedUtxos, unconfirmedStxos, notes, txs, deposits, coinbases, parents };
    let view = build({ ...input, privateEvents: events });
    // A change in the private balance that no public data explains is kept as its own row, once two checks agree on it
    const diff = balance.total_shielded_sats - view.privateBook, tip = this.chain.at(-1), settled = !unconfirmedUtxos.length && !unconfirmedStxos.length;
    if (diff && settled && this.lastDiff === diff + tip) { events.push({ id: events.length + 1, delta: diff, height: this.store.get('seen', false) ? this.chain.length - 1 : null, time: this.store.get('seen', false) ? Math.floor(Date.now() / 1000) : 0 }); view = build({ ...input, privateEvents: events }); this.lastDiff = null; } else this.lastDiff = diff ? diff + tip : null;
    if (!diff) this.store.data.seen = true;
    this.store.save();

    const listedKeys = new Set(listed.map((u) => opKey(u.outpoint))), spending = new Set(unconfirmedStxos.map((s) => opKey(s.output.outpoint)));
    const missing = utxos.filter((u) => !u.output.content.Withdrawal && !listedKeys.has(opKey(u.outpoint)) && !spending.has(opKey(u.outpoint)));
    return { ...view, height: this.chain.length, missing: { count: missing.length, value: missing.reduce((a, u) => a + u.output.content.Value, 0) }, nodeBalance: balance, addressCount: publicAddrs.length };
  }

  // Coins can sit on addresses this wallet has not generated yet, for example after it was restored.
  // Adds 20 public addresses at a time and looks at the chain, until a batch has never been used.
  async lookForCoins(limit = 10) {
    const { rpc } = this.node; let found = 0, added = 0;
    for (let round = 0; round < limit; round++) {
      const batch = []; for (let i = 0; i < 20; i++) batch.push(await rpc('get_new_transparent_address'));
      added += 20;
      const [u, s] = await Promise.all([rpc('get_utxos', batch), rpc('get_stxos', batch)]);
      found += u.length; if (!u.length && !s.length) break;
    }
    return { found, added };
  }
}

module.exports = { Wallet, Store };
