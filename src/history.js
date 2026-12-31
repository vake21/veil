// Rebuilds the wallet's transactions, coins and addresses from what the node knows. No network access here.
'use strict';
const opKey = (op) => { const [type] = Object.keys(op), v = op[type]; return type === 'Regular' || type === 'Coinbase' ? type + ':' + v.txid + ':' + v.vout : type + ':' + (typeof v === 'string' ? v : JSON.stringify(v)); };
const opType = (op) => Object.keys(op)[0];
const opTxid = (op) => { const v = op[opType(op)]; return typeof v === 'string' ? v.split(':')[0] : v.txid || (v.outpoint && v.outpoint.txid) || JSON.stringify(v); };
const opVout = (op) => { const v = op[opType(op)]; return typeof v === 'string' ? Number(v.split(':')[1]) : v.vout ?? 0; };
const withdrawal = (out) => out.content.Withdrawal || null;
const valueOf = (out) => { const w = withdrawal(out); if (!w) return out.content.Value; return (w.value_sats ?? w.value ?? 0) + (w.main_fee_sats ?? w.main_fee ?? 0); };
const inputOp = (i) => (Array.isArray(i) ? i[0] : i);

// Every transaction that has to be fetched to explain these coins
function txidsOf({ utxos, stxos, unconfirmedUtxos = [], unconfirmedStxos = [] }) {
  const ids = new Set();
  for (const u of [...utxos, ...unconfirmedUtxos]) if (opType(u.outpoint) === 'Regular') ids.add(u.outpoint.Regular.txid);
  for (const s of [...stxos, ...unconfirmedStxos]) {
    const op = s.outpoint || s.output.outpoint, inp = s.output.inpoint || s.inpoint;
    if (opType(op) === 'Regular') ids.add(op.Regular.txid);
    if (inp && inp.Regular) ids.add(inp.Regular.txid);
  }
  return [...ids];
}

/*
 * txs:       txid -> { tx, height, time } (height null while unconfirmed)
 * deposits:  eCash txid -> { time, height }
 * coinbases: coinbase txid -> { time, height }
 * privateEvents: changes in the private balance that this app noticed but no public data explains
 * sent:      payments made with this app: { txid, kind, to, amount, fee, height, time }
 */
function build({ publicAddrs, privateAddrs, utxos, stxos, unconfirmedUtxos = [], unconfirmedStxos = [], notes, txs, deposits = {}, coinbases = {}, privateEvents = [], parents = {}, sent = [] }) {
  const own = new Set(publicAddrs), outs = new Map(), made = new Map(sent.map((s) => [s.txid, s]));
  const add = (op, out, extra) => { const k = opKey(op); if (!outs.has(k)) outs.set(k, { key: k, op, out, ...extra }); else Object.assign(outs.get(k), extra); };
  utxos.forEach((u) => add(u.outpoint, u.output, {}));
  stxos.forEach((s) => add(s.outpoint || s.output.outpoint, s.output.output.output || s.output.output, { spent: true }));
  unconfirmedUtxos.forEach((u) => add(u.outpoint, u.output, { wait: true }));
  unconfirmedStxos.forEach((s) => add(s.output.outpoint || s.outpoint, s.output.output, { spent: true }));

  // The node lists coins in a different order every time. Everything below follows these two fixed orders instead, so rows never swap.
  const by = (f) => (a, b) => (f(a) < f(b) ? -1 : f(a) > f(b) ? 1 : 0), owned = [...outs.values()].sort(by((o) => o.key)), secret = [...notes].sort(by((n) => n.nullifier));
  const turn = new Map(sent.map((s, n) => [s.txid, n])); // payments made here, in the order they were made
  const rows = [], Pub = 'Public', Priv = 'Private';
  const side = (kind, type, addr, sats, isMine) => ({ kind, type, addr, sats, mine: !!isMine });
  const single = (op, out, info, title, from, note) => ({ id: opTxid(op), time: info?.time ?? null, height: info?.height ?? null, type: Pub, title, amount: valueOf(out), value: valueOf(out), fee: null, ins: [from], outs: [side('You (public)', Pub, out.address, valueOf(out), true)], note });
  for (const o of owned) {
    const t = opType(o.op);
    if (t === 'Deposit') rows.push({ ...single(o.op, o.out, deposits[opTxid(o.op)], 'Deposit from eCash', side('eCash deposit', 'eCash', 'From an eCash wallet', valueOf(o.out)), 'Deposits always arrive as public coins. The fee was paid on eCash.'), type: 'Deposit', block: deposits[opTxid(o.op)]?.height, chain: 'eCash' });
    else if (t === 'Coinbase') rows.push({ ...single(o.op, o.out, coinbases[opTxid(o.op)], 'Block reward', side('Block reward', 'eCash', 'Fees from the zSide block you mined', valueOf(o.out)), 'You mined this zSide block, so its fees were paid to you.'), block: coinbases[opTxid(o.op)]?.height });
    else if (t !== 'Regular') rows.push({ ...single(o.op, o.out, null, 'Withdrawal returned', side('Returned withdrawal', 'eCash', 'The withdrawal did not go through', valueOf(o.out)), 'Miners did not approve this withdrawal, so the coins came back as public coins.'), type: 'Withdrawal' });
  }

  const regular = Object.entries(txs).map(([id, t]) => ({ id, ...t })).sort((a, b) => (a.height ?? 1e12) - (b.height ?? 1e12) || by((r) => r.id)(a, b));
  let book = 0;
  for (const { id, tx, height, time } of regular) {
    const ins = tx.inputs.map((i) => { const k = opKey(inputOp(i)), m = outs.get(k), p = m ? m.out : parents[k]; return { mine: !!(p && own.has(p.address)), out: p }; });
    const balance = tx.orchard_bundle ? tx.orchard_bundle.balance ?? tx.orchard_bundle.value_balance ?? 0 : 0; // positive: private coins became public
    const myIn = ins.filter((i) => i.mine).reduce((a, i) => a + valueOf(i.out), 0);
    const known = ins.every((i) => i.out);
    const totalOut = tx.outputs.reduce((a, o) => a + valueOf(o), 0);
    const fee = known ? ins.reduce((a, i) => a + valueOf(i.out), 0) + balance - totalOut : null;
    const sentPublic = myIn > 0, toPrivate = sentPublic && balance < 0, fromPrivate = !sentPublic && balance > 0 && (made.get(id)?.kind === 'unshield' || book >= balance);
    const isMine = (o) => own.has(o.address) && !withdrawal(o);
    const back = tx.outputs.filter(isMine).reduce((a, o) => a + valueOf(o), 0);
    const wd = tx.outputs.find(withdrawal);
    const me = sentPublic || fromPrivate, others = tx.outputs.filter((o) => !isMine(o));
    let type = Pub, title, amount, note;
    if (toPrivate) { type = 'Public → Private'; title = 'Made private'; amount = -balance; book -= balance; note = 'Only the fee left your wallet. The amount made private is visible to everyone, but what you do with it afterwards is hidden.'; }
    else if (fromPrivate) { type = 'Private → Public'; title = 'Made public'; amount = back; book -= balance; note = 'Only the fee left your wallet. The amount made public is visible to everyone, but not which private coin it came from.'; }
    else if (sentPublic && wd) { type = 'Withdrawal'; title = 'Withdrawal to eCash'; amount = withdrawal(wd).value_sats ?? withdrawal(wd).value; note = 'Miners vote on every withdrawal, which can take months.'; }
    else if (sentPublic && !others.length) { title = 'Moved to yourself'; amount = back; note = 'Both ends of this payment are yours, so only the fee left your wallet.'; }
    else if (sentPublic) { title = 'Sent'; amount = others.reduce((a, o) => a + valueOf(o), 0); note = 'This was a public payment, so anyone can see it.'; }
    else { title = 'Received'; amount = back; note = 'This was a public payment, so anyone can see it.'; }
    const change = new Set(); if (me && title !== 'Made public' && title !== 'Moved to yourself') tx.outputs.forEach((o, n) => { if (isMine(o)) change.add(n); });
    if (title === 'Moved to yourself') tx.outputs.forEach((o, n) => { if (n > 0 && isMine(o)) change.add(n); });
    const value = (toPrivate ? -balance : 0) - (fromPrivate ? balance : 0) + back - myIn;
    rows.push({ id, time, height, block: height, type, title, amount, value, fee, feeNote: me ? 'Paid by you' : 'Paid by the sender', note, change,
      ins: [...(balance > 0 ? [side(fromPrivate ? 'Your private coins' : 'Sender is hidden', Priv, 'Private coins are not listed', balance, fromPrivate)] : []), ...ins.map((i) => (i.mine ? side('You (public)', Pub, i.out.address, valueOf(i.out), true) : side('Sender (public)', Pub, i.out ? i.out.address : 'Unknown', i.out ? valueOf(i.out) : null)))],
      outs: [...(balance < 0 ? [side(toPrivate ? 'You (private)' : 'Private recipient', Priv, toPrivate ? 'One of your private addresses' : 'Hidden', -balance, toPrivate)] : []), ...tx.outputs.map((o, n) => { const w = withdrawal(o); return w ? side('eCash address', 'eCash', w.main_address, valueOf(o)) : side(isMine(o) ? (change.has(n) ? 'Your change (public)' : 'You (public)') : 'Recipient (public)', Pub, o.address, valueOf(o), isMine(o)); })] });
  }
  // A private payment made here: only this app knows where it went
  for (const s of sent) if (s.kind === 'private') {
    const self = privateAddrs.includes(s.to), out = s.fee + (self ? 0 : s.amount); book -= out;
    rows.push({ id: s.txid, time: s.time, height: s.height, block: s.height, type: Priv, title: self ? 'Moved to yourself' : 'Sent', amount: s.amount, value: -out, fee: s.fee, feeNote: 'Paid by you', ins: [side('Your private coins', Priv, 'Chosen at random', null, false)], outs: [side(self ? 'You (private)' : 'Recipient (private)', Priv, s.to, s.amount, false)], wait: s.height === null, note: 'You can see these details because you made this payment here. Everyone else sees only that a private transaction happened, and its fee. Any change came back to you as a private coin.' });
  }
  for (const e of privateEvents) {
    book += e.delta;
    rows.push({ id: 'private-' + e.id, time: e.time, height: e.height, block: e.height, type: Priv, title: e.delta > 0 ? 'Private coins arrived' : 'Private coins left', amount: Math.abs(e.delta), value: e.delta, fee: null, ins: [], outs: [], note: 'The wallet noticed this change in your private balance. The zSide node does not say which transaction caused it.' + (e.unsure ? ' It may be more than one payment.' : '') });
  }

  const last = Number.MAX_SAFE_INTEGER;
  rows.sort((a, b) => (a.height === null && a.time === null ? last : a.time ?? 0) - (b.height === null && b.time === null ? last : b.time ?? 0) || (a.value < 0) - (b.value < 0) || (turn.get(a.id) ?? -1) - (turn.get(b.id) ?? -1) || by((r) => r.id)(a, b));
  // The balance after each transaction, and how much of it is private and public. Moving coins between the two changes both.
  let run = 0, priv = 0; rows.forEach((r, i) => { r.i = i; r.bal = run += r.value; priv += r.type === Priv ? r.value : r.type === 'Public → Private' ? r.amount : r.type === 'Private → Public' ? r.value - r.amount : 0; r.privBal = priv; r.pubBal = run - priv; r.wait ||= r.time === null && r.height === null && !!txs[r.id]; });
  const at = new Map(rows.map((r) => [r.id, r]));

  const coins = owned.filter((o) => !o.spent && !withdrawal(o.out)).map((o) => { const t = at.get(opTxid(o.op)); return { key: o.key, op: o.op, type: Pub, value: valueOf(o.out), addr: o.out.address, output: opTxid(o.op) + ':' + opVout(o.op), tx: t?.i ?? null, time: t?.time ?? null, wait: !!o.wait, change: !!t?.change?.has(opVout(o.op)) }; });
  const shields = rows.filter((r) => r.type === 'Public → Private');
  const arrived = rows.filter((r) => r.id.startsWith('private-') && r.value > 0); // private coins sent here by someone else
  const byNote = new Map(privateEvents.filter((e) => e.note).map((e) => [e.note, at.get('private-' + e.id)])), taken = new Set(byNote.values());
  secret.forEach((n) => { const same = [...shields, ...arrived].filter((r) => r.amount === n.value_sats && !taken.has(r)), t = byNote.get('Note:' + n.nullifier) || (same.length === 1 ? same[0] : null); coins.push({ key: 'Note:' + n.nullifier, type: Priv, value: n.value_sats, addr: n.recipient, output: t && shields.includes(t) ? t.id + ':private' : null, tx: t?.i ?? null, time: t?.time ?? null, wait: false, change: false }); });

  const used = new Map();
  const touch = (addr, type, r, change) => { const a = used.get(addr) || { addr, type, tx: r?.i ?? null, txs: new Set(), change: false }; if (r) a.txs.add(r.i); a.change ||= change; used.set(addr, a); };
  rows.forEach((r) => { r.ins.forEach((x) => x.mine && x.type === Pub && touch(x.addr, Pub, r, false)); r.outs.forEach((x) => x.mine && x.type === Pub && touch(x.addr, Pub, r, x.kind.startsWith('Your change'))); });
  coins.filter((c) => c.type === Priv).forEach((c) => touch(c.addr, Priv, rows[c.tx], false));
  const addrs = [...used.values()].sort((a, b) => (a.tx ?? 1e9) - (b.tx ?? 1e9)).map((a) => ({ addr: a.addr, type: a.type, change: a.change, tx: a.tx, count: a.txs.size || 1 }));
  for (const [type, list] of [[Pub, publicAddrs], [Priv, privateAddrs]]) list.filter((x) => !used.has(x)).slice(0, 20).forEach((addr) => addrs.push({ addr, type, change: false, tx: null, count: 0 }));
  rows.forEach((r) => { delete r.change; });
  return { txs: rows, coins, addrs, privateBook: book };
}

// Which of these new private coins make up an increase of the private balance? Change from the wallet's own payments can be
// among them. Returns the coins only if there is one possible answer; exact is false if coins of equal size could be swapped.
function arrivals(delta, coins) {
  if (!(delta > 0) || !coins.length) return null;
  if (coins.length > 14) return coins.reduce((a, c) => a + c.value, 0) === delta ? { coins, exact: true } : null;
  const found = [];
  const look = (i, left, got) => { if (left === 0) { found.push(got); return; } if (i >= coins.length || left < 0) return; look(i + 1, left - coins[i].value, [...got, coins[i]]); look(i + 1, left, got); };
  look(0, delta, []);
  const sizes = new Set(found.map((f) => f.map((c) => c.value).sort((a, b) => a - b).join()));
  return sizes.size === 1 ? { coins: found[0], exact: found.length === 1 } : null;
}

module.exports = { arrivals, build, txidsOf, opKey, opTxid, opType, inputOp };
