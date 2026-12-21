'use strict';
const test = require('node:test'), assert = require('node:assert'), { build, txidsOf } = require('../src/history'), { ALLOWED, SPEND, connect } = require('../src/node');
const out = (address, v) => ({ address, content: { Value: v } }), reg = (txid, vout) => ({ Regular: { txid, vout } }), tx = (inputs, outputs, balance) => ({ inputs: inputs.map((i) => [i, {}]), outputs, orchard_bundle: balance === undefined ? null : { balance } });
// deposit 1000 -> make 600 private (fee 10, change 390) -> make 200 public (fee 10) -> pay 100 (fee 10, change 280) -> receive 50 -> withdraw 40 (fees 10 + 5, change 225)
const D = { Deposit: 'dd:0' }, spent = (op, o, txid) => ({ outpoint: op, output: { output: o, inpoint: { Regular: { txid, vin: 0 } } } });
const base = () => ({
  publicAddrs: ['a', 'b', 'c', 'd', 'e', 'f', 'x', 'y'], privateAddrs: ['p', 'q'],
  stxos: [spent(D, out('a', 1000), 't1'), spent(reg('t1', 0), out('b', 390), 't3'), spent(reg('t3', 1), out('d', 280), 't5')],
  utxos: [{ outpoint: reg('t2', 0), output: out('c', 190) }, { outpoint: reg('t4', 0), output: out('e', 50) }, { outpoint: reg('t5', 1), output: out('f', 225) }],
  notes: [{ nullifier: 'n', recipient: 'p', value_sats: 400 }],
  txs: {
    t1: { height: 1, time: 100, tx: tx([D], [out('b', 390)], -600) }, t2: { height: 2, time: 200, tx: tx([], [out('c', 190)], 200) },
    t3: { height: 3, time: 300, tx: tx([reg('t1', 0)], [out('z', 100), out('d', 280)]) }, t4: { height: 4, time: 400, tx: tx([reg('zz', 0)], [out('e', 50), out('z', 5)]) },
    t5: { height: 5, time: 500, tx: tx([reg('t3', 1)], [{ address: 'f', content: { Withdrawal: { value_sats: 40, main_fee_sats: 5, main_address: 'bc1' } } }, out('f', 225)]) },
  },
  deposits: { dd: { time: 50, height: 9 } }, parents: { 'Regular:zz:0': out('z', 60) },
});
const sum = (xs) => xs.reduce((a, c) => a + c.value, 0);
test('every kind of transaction is recognised and adds up', () => {
  const v = build(base());
  assert.deepEqual(v.txs.map((t) => [t.title, t.type, t.value, t.fee]), [['Deposit from eCash', 'Deposit', 1000, null], ['Made private', 'Public → Private', -10, 10], ['Made public', 'Private → Public', -10, 10], ['Sent', 'Public', -110, 10], ['Received', 'Public', 50, 5], ['Withdrawal to eCash', 'Withdrawal', -55, 10]]);
  assert.equal(v.txs.at(-1).bal, 865); assert.equal(sum(v.coins), 865); assert.equal(v.privateBook, 400);
  for (const t of v.txs) if (t.fee !== null) assert.equal(t.ins.reduce((a, x) => a + x.sats, 0), t.outs.reduce((a, x) => a + x.sats, 0) + t.fee, t.title);
});
test('a private change with no public trace becomes its own row', () => { const b = base(); b.notes[0].value_sats = 500; const v = build({ ...b, privateEvents: [{ id: 1, delta: 100, height: 6, time: 600 }] }); assert.equal(v.privateBook, 500); assert.equal(sum(v.coins), v.txs.at(-1).bal); assert.equal(v.txs.at(-1).type, 'Private'); });
test('an unconfirmed payment is listed last and its coin is no longer available', () => {
  const b = base(), op = reg('t2', 0); b.txs.u = { height: null, time: null, tx: tx([op], [out('z', 90), out('x', 90)]) };
  b.unconfirmedStxos = [{ output: { outpoint: op, output: out('c', 190) }, inpoint: { Regular: { txid: 'u', vin: 0 } } }]; b.unconfirmedUtxos = [{ outpoint: reg('u', 1), output: out('x', 90) }];
  const v = build(b); assert.equal(v.txs.at(-1).id, 'u'); assert.equal(v.txs.at(-1).wait, true); assert.equal(sum(v.coins), v.txs.at(-1).bal); assert.ok(txidsOf(b).includes('u'));
});
test('20 unused addresses are offered in each receive list', () => { const b = base(); b.publicAddrs.push(...Array.from({ length: 50 }, (_, i) => 'new' + i)); const v = build(b); assert.equal(v.addrs.filter((a) => a.type === 'Public' && !a.count).length, 20); assert.deepEqual(v.addrs.filter((a) => a.change).map((a) => a.addr), ['b', 'd', 'f']); });
test('reading the wallet can never spend, and dangerous node commands are out of reach', async () => {
  const n = connect({ zside: 'http://127.0.0.1:1' });
  for (const m of ALLOWED) { assert.match(m, /^(get|balance$|format_)/); assert.ok(!SPEND.has(m)); }
  for (const m of SPEND) await assert.rejects(n.rpc(m), /not allowed/);
  for (const m of ['set_seed_from_mnemonic', 'stop', 'mine', 'create_withdrawal', 'create_transparent_transfer']) { await assert.rejects(n.rpc(m), /not allowed/); await assert.rejects(n.spend(m), /not allowed/); }
});
test('a payment on its way from private coins is listed as received', () => {
  const tx = { inputs: [], outputs: [{ address: 'me', content: { Value: 500 } }], orchard_bundle: { balance: 600 } }, outpoint = { Regular: { txid: 'pending-1', vout: 0 } };
  const v = require('../src/history').build({ publicAddrs: ['me'], privateAddrs: [], utxos: [], stxos: [], unconfirmedUtxos: [{ outpoint, output: tx.outputs[0] }], unconfirmedStxos: [], notes: [], txs: { 'pending-1': { tx, height: null, time: null } } });
  require('node:assert').deepEqual([v.txs.length, v.txs[0].title, v.txs[0].value, v.txs[0].wait, v.coins[0].wait], [1, 'Received', 500, true, true]);
});

test('a private coin sent by someone else gets the date its arrival was noticed', () => {
  const b = base(); b.notes = [{ nullifier: '0xn1', recipient: b.privateAddrs[0], value_sats: 5000 }]; b.privateEvents = [{ id: 1, delta: 5000, height: 7, time: 1700000000 }];
  const v = build(b), c = v.coins.find((x) => x.key === 'Note:0xn1'); assert.equal(c.time, 1700000000); assert.equal(v.txs[c.tx].title, 'Private coins arrived'); assert.equal(c.output, null);
  b.privateEvents.push({ id: 2, delta: 5000, height: 8, time: 1700000600 }); b.notes.push({ nullifier: '0xn2', recipient: b.privateAddrs[0], value_sats: 5000 });
  assert.ok(build(b).coins.filter((x) => x.type === 'Private').every((x) => x.time === null), 'two arrivals of the same amount cannot be told apart');
});
