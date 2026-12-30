// Everything needed to prepare a payment: reading amounts and addresses, choosing coins, and
// writing down the exact transaction for the zSide node to sign. No network access here.
'use strict';
const { createHash, randomInt } = require('node:crypto');
const { blake3 } = require('@noble/hashes/blake3'), { base58, bech32, bech32m } = require('@scure/base');

const FEE = 1000, MAIN_FEE = 10000, MAX_FEE = 1000000, MIN_WITHDRAWAL = 1000, MAX_MONEY = 21e14;

// Reads an amount as whole sats, without rounding. Returns null if it is not a valid amount.
function toSats(text, unit) {
  const t = String(text ?? '').replace(/,/g, '').trim(), m = /^(\d*)(?:\.(\d*))?$/.exec(t);
  if (!t || !m || !(m[1] || m[2])) return null;
  const places = unit === 'sats' ? 0 : 8, frac = (m[2] || '').replace(/0+$/, '');
  if (frac.length > places) return null;
  const n = Number((m[1] || '0') + frac.padEnd(places, '0'));
  return n <= MAX_MONEY ? n : null;
}

const sha = (b) => createHash('sha256').update(b).digest();
function publicAddress(text) {
  let t = text; const d = /^(s98_([^_]+)_)([0-9a-f]{6})$/.exec(t);
  if (d) { if (sha(d[1]).toString('hex').slice(0, 6) !== d[3]) return null; t = d[2]; }
  try { const b = base58.decode(t); return b.length === 20 ? t : null; } catch { return null; }
}
// Private addresses start with shld1. Before zSide 0.19.4 the same addresses started with t-shld1, which stays valid.
// Veil keeps and compares every private address in the new spelling. (Not /i for shld: "shLd" could begin a public address.)
const isPrivate = (text) => /^(?:t-shld|T-SHLD|shld)/.test(text);
function privateAddress(text) { try { const { prefix, words } = bech32m.decode(text, 1000); return (prefix === 'shld' || prefix === 't-shld') && bech32m.fromWords(words).length === 43 ? bech32m.encode('shld', words, 1000) : null; } catch { return null; } }
const newSpelling = (text) => (/^t-shld1/.test(text) && privateAddress(text)) || text;
// Nodes before 0.19.4, such as the one in an older BitWindow, only know the old spelling; newer ones take both
const oldSpelling = (text) => bech32m.encode('t-shld', bech32m.decode(text, 1000).words, 1000);

// The script an eCash address stands for, or null if the address is not valid
function mainScript(text, network = 'mainnet') {
  const [hrp, p2pkh, p2sh] = network === 'mainnet' ? ['bc', 0, 5] : ['bcrt', 111, 196];
  for (const coder of [bech32, bech32m]) {
    try {
      const { prefix, words } = coder.decode(text, 90), v = words[0], prog = Buffer.from(coder.fromWords(words.slice(1)));
      if (prefix !== hrp || (v === 0) !== (coder === bech32)) continue;
      if ((v === 0 && (prog.length === 20 || prog.length === 32)) || (v === 1 && prog.length === 32)) return Buffer.concat([Buffer.from([v ? 0x50 + v : 0, prog.length]), prog]);
    } catch { /* not this kind */ }
  }
  try {
    const b = Buffer.from(base58.decode(text)); if (b.length !== 25 || !sha(sha(b.subarray(0, 21))).subarray(0, 4).equals(b.subarray(21))) return null;
    const h = b.subarray(1, 21);
    if (b[0] === p2pkh) return Buffer.concat([Buffer.from([0x76, 0xa9, 20]), h, Buffer.from([0x88, 0xac])]);
    if (b[0] === p2sh) return Buffer.concat([Buffer.from([0xa9, 20]), h, Buffer.from([0x87])]);
  } catch { /* not an address */ }
  return null;
}

// Coin choice copied from eCash Nest: first an exact match with no change (branch and bound), then the knapsack search.
// zSide fees are one flat amount, so a coin costs nothing extra to spend.
const MIN_CHANGE = 100000, sum = (xs) => xs.reduce((a, c) => a + c.value, 0);
function choose(coins, target, coin = () => randomInt(2) === 1) {
  const pool = coins.filter((c) => c.value > 0).sort((a, b) => b.value - a.value);
  if (!(target > 0) || sum(pool) < target) return [];
  let tries = 100000;
  const exact = (i, left, rest) => { if (left === 0) return []; if (tries-- <= 0 || i >= pool.length || left < 0 || rest < left) return null; const a = exact(i + 1, left - pool[i].value, rest - pool[i].value); return a ? [pool[i], ...a] : exact(i + 1, left, rest - pool[i].value); };
  const hit = exact(0, target, sum(pool)); if (hit) return hit;
  const low = pool.filter((c) => c.value < target + MIN_CHANGE), big = pool.filter((c) => c.value >= target + MIN_CHANGE).pop();
  if (sum(low) < target) return big ? [big] : [];
  const search = (goal) => { let best = low, bv = sum(low); for (let r = 0; r < 1000 && bv !== goal; r++) { let t = 0, done = false; const inc = new Set(); for (let p = 0; p < 2 && !done; p++) low.forEach((c) => { if (inc.has(c) || (p === 0 && !coin())) return; if (t + c.value >= goal) { done = true; if (t + c.value < bv) { bv = t + c.value; best = [...inc, c]; } } else { t += c.value; inc.add(c); } }); } return [best, bv]; };
  let [best, bv] = search(target);
  if (bv !== target && sum(low) >= target + MIN_CHANGE) [best, bv] = search(target + MIN_CHANGE);
  return big && ((bv !== target && bv < target + MIN_CHANGE) || big.value <= bv) ? [big] : best;
}
// What the zSide node itself does when it makes public coins private: smallest first, until the total is above the target
function smallestFirst(coins, target) { const out = []; let t = 0; for (const c of [...coins].sort((a, b) => a.value - b.value)) { if (t > target) break; out.push(c); t += c.value; } return out; }

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const hex = (h) => { const b = Buffer.from(h, 'hex'); if (b.length !== 32) throw new Error('Bad transaction ID'); return b; }, flip = (h) => hex(h).reverse();
function encodeOutpoint(op) {
  const [type] = Object.keys(op), v = op[type];
  if (type === 'Regular' || type === 'Coinbase') return Buffer.concat([Buffer.from([type === 'Regular' ? 0 : 1]), hex(v.txid), u32(v.vout)]);
  if (type === 'Deposit') { const [t, n] = v.split(':'); return Buffer.concat([Buffer.from([2]), flip(t), u32(Number(n))]); }
  if (type === 'UnsuccessfulWithdrawal') return Buffer.concat([Buffer.from([3]), flip(v.m6id), u32(v.height), u32(v.vout)]);
  throw new Error('Unknown coin type');
}
function encodeOutput(o, network) {
  const a = Buffer.from(base58.decode(o.address)), w = o.content.Withdrawal; if (a.length !== 20) throw new Error('Bad address');
  if (!w) return Buffer.concat([a, Buffer.from([0]), u64(o.content.Value)]);
  const s = mainScript(w.main_address, network); if (!s) throw new Error('Bad eCash address');
  return Buffer.concat([a, Buffer.from([1]), u64(w.value_sats ?? w.value), u64(w.main_fee_sats ?? w.main_fee), u32(s.length), s]);
}
const coinHash = (op, out, network) => [...blake3(Buffer.concat([encodeOutpoint(op), encodeOutput(out, network)]))];

// Spends exactly these coins. What is left after the outputs and the fee goes to the change address.
function buildPublic({ coins, outputs, fee, changeAddress, network }) {
  const change = sum(coins) - outputs.reduce((a, o) => a + (o.content.Value ?? o.content.Withdrawal.value_sats + o.content.Withdrawal.main_fee_sats), 0) - fee;
  if (!coins.length || !(fee > 0) || !Number.isSafeInteger(change) || change < 0) throw new Error('The amounts do not add up.');
  if (new Set(coins.map((c) => c.key)).size !== coins.length) throw new Error('The same coin was picked twice.');
  const tx = { inputs: coins.map((c) => [c.op, coinHash(c.op, { address: c.addr, content: { Value: c.value } }, network)]), proof: { targets: [], hashes: [] }, orchard_bundle: null, outputs: change ? [...outputs, { address: changeAddress, content: { Value: change } }] : outputs };
  return tx;
}
const txidOf = (tx, network) => Buffer.from(blake3(Buffer.concat([u32(tx.inputs.length), ...tx.inputs.flatMap(([op, h]) => [encodeOutpoint(op), Buffer.from(h)]), u32(tx.outputs.length), ...tx.outputs.map((o) => encodeOutput(o, network)), Buffer.from([0])]))).toString('hex');

/*
 * Turns what was typed into a payment, or says what is wrong with it.
 * kind: send | shield | unshield | withdraw.  data: the last snapshot of the wallet.
 */
function plan(kind, a, data, network = 'mainnet') {
  const to = String(a.to ?? '').trim(), fixed = kind === 'shield' || kind === 'unshield' || (kind === 'send' && isPrivate(to));
  // Anything with private coins always pays zSide's standard fee: the fee is public, so any other would stand out
  const fee = fixed ? FEE : toSats(a.fee, a.feeUnit), pub = data.coins.filter((c) => c.type === 'Public' && c.ready), priv = data.coins.filter((c) => c.type === 'Private' && !c.wait);
  const picked = a.coins?.length ? pub.filter((c) => a.coins.includes(c.key)) : null, toPrivate = kind === 'send' && isPrivate(to), usesPrivate = toPrivate || kind === 'unshield';
  const from = usesPrivate ? priv : kind === 'withdraw' ? picked || [] : kind === 'send' && picked ? picked : pub, avail = sum(from), mainFee = kind === 'withdraw' ? MAIN_FEE : 0, extra = (fee || 0) + mainFee;
  const amount = a.max ? Math.max(0, avail - extra) : toSats(a.amount, a.unit), r = { kind, to, amount, fee, mainFee, avail, usesPrivate, picked: picked?.length || 0, coins: [], change: 0, error: '', warnings: [], label: String(a.label ?? '').trim().slice(0, 500) };
  const fail = (error) => ({ ...r, error });
  if (kind === 'withdraw' && !picked?.length) return fail('Pick at least one public coin.');
  if (kind === 'send' || kind === 'withdraw') {
    if (!to) return fail(kind === 'send' ? 'Enter an address.' : 'Enter your eCash address.');
    if (kind === 'withdraw') { if (!mainScript(to, network)) return fail('That is not a valid eCash address.'); }
    else if (toPrivate) { const p = privateAddress(to); if (!p) return fail('That private address has a mistake in it. Copy it again.'); if (picked) return fail('You picked public coins, which can only pay a public address. Change the address, or let the wallet choose.'); r.to = p; }
    else { const p = publicAddress(to); if (!p) return fail(mainScript(to, network) ? 'That is an eCash address, not a zSide address. Use Withdraw to send coins to eCash.' : 'That is not a valid zSide address.'); r.to = p; }
  }
  if (fee === null || fee < 1) return fail('Enter a fee.');
  if (fee > MAX_FEE) return fail('That fee is more than 0.01 ECX, which looks like a mistake.');
  if (!amount) return fail(a.max ? 'Not enough coins to cover the fee.' : amount === null && String(a.amount ?? '').trim() ? 'That is not a valid amount.' : 'Enter an amount.');
  if (kind === 'withdraw' && amount < MIN_WITHDRAWAL) return fail('A withdrawal has to be at least 1,000 sats.');
  const need = amount + extra;
  if (need > avail) return fail(picked ? 'That is more than the coins you picked, including the fee. Pick another coin or lower the amount.' : 'That is more than you can spend right now, including the fee.');
  if (!usesPrivate) {
    if (kind === 'shield') { const seen = pub.concat(data.locked || []); r.coins = smallestFirst(seen, need); if (r.coins.some((c) => c.locked)) return fail('Your last payment has to get into a block first. Then you can make coins private.'); }
    else r.coins = picked || choose(pub, need);
    r.change = sum(r.coins) - need; if (r.change < 0 || !r.coins.length) return fail('The wallet could not find coins for this amount.');
  } else if (sum(priv.filter((c) => c.ready)) < need) r.warnings.push('Some of your private coins arrived recently. They can be spent 3 zSide blocks after they arrive, so this may have to wait.');
  else if (fee > 32000) r.warnings.push('This fee is much higher than the standard 1,000 sats, and paying more does not make a payment faster.');
  return r;
}

/*
 * Could making this amount public be linked to coins made private earlier? Both amounts are visible to everyone.
 * txs: the wallet's transactions, oldest first.  Returns a note for the review screen, or ''.
 */
const DAY = 86400, ecx = (n) => (n / 1e8).toFixed(8).replace(/\.?0+$/, '');
function linkRisk(amount, fee, avail, txs = [], now = Math.floor(Date.now() / 1000)) {
  const at = (t) => t.time ?? now, near = (n, target) => Math.abs(n - target) <= Math.max(target * 0.02, 2 * FEE); // no time yet: it is happening now
  const shields = txs.map((t, i) => ({ amount: t.amount, time: at(t), type: t.type, out: txs.slice(i + 1).filter((x) => x.type === 'Private → Public').reduce((a, x) => a + x.amount + (x.fee || 0), 0) }))
    .filter((t) => t.type === 'Public → Private' && now - t.time <= 30 * DAY).reverse();
  const same = (n) => shields.find((s) => near(n + fee, s.amount)), adds = (n) => shields.find((s) => s.out && near(s.out + n + fee, s.amount));
  const on = (s) => new Date(s.time * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  let s = same(amount);
  if (s) {
    let better = 0; for (let p = 1; p <= s.amount; p *= 10) for (const n of [p, 2 * p, 5 * p]) if (n >= FEE && n <= s.amount / 2 && n + fee <= avail && !same(n) && !adds(n)) better = n;
    return `This could be linked to you. You made ${ecx(s.amount)} ECX private on ${on(s)}. Making almost the same amount public lets others guess that both were you.` + (better ? ` A different round amount, such as ${ecx(better)} ECX, is harder to match.` : '');
  }
  if ((s = adds(amount))) return `This could be linked to you. Together with what you recently made public, this comes to almost the ${ecx(s.amount)} ECX you made private on ${on(s)}. Waiting longer or choosing a smaller amount makes it harder to match.`;
  if (shields.some((x) => now - x.time < DAY)) return 'You made coins private less than a day ago. Waiting longer before making coins public makes the two harder to link.';
  return '';
}

// The ID of the mining reward in a block
const rewardId = (h) => Buffer.from(blake3(Buffer.concat([hex(h.merkle_root), flip(h.prev_main_hash), ...(h.prev_side_hash ? [Buffer.from([1]), hex(h.prev_side_hash)] : [Buffer.from([0])])]))).toString('hex');

const idOfText = (t) => Buffer.from(blake3(Buffer.from(t))).toString('hex').slice(0, 40);

module.exports = { idOfText, rewardId, plan, linkRisk, choose, smallestFirst, buildPublic, coinHash, txidOf, toSats, publicAddress, privateAddress, newSpelling, oldSpelling, mainScript, FEE, MAIN_FEE };
