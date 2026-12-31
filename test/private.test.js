const test = require('node:test'), assert = require('node:assert'), { Wallet } = require('../src/wallet');
const link = (view, seen, chain = ['a', 'b', 'c', 'd']) => Wallet.prototype.linkPrivate.call({ store: { get: () => seen }, chain, timeOf: async (h) => ({ a: 100, b: 200, c: 300, d: 400 })[h] }, view);
const send = (i, height, extra = {}) => ({ i, id: 'tx' + i, type: 'Private', title: 'Sent', value: -5000, height, time: height * 100 + 100, wait: false, ...extra });
const coin = (key, extra = {}) => ({ key, type: 'Private', tx: null, output: null, time: null, change: false, wait: false, ...extra });

test('private change is linked to the payment it came back from', async () => {
  const v = { txs: [send(0, 0), send(1, 2)], coins: [coin('n1'), coin('n2')] };
  await link(v, { n1: 2, n2: 4 }); // n1 first seen with block 1 on top, n2 with block 3
  assert.deepEqual([v.coins[0].tx, v.coins[0].output, v.coins[0].change, v.coins[0].time], [0, 'tx0:private', true, 100]);
  assert.equal(v.coins[1].tx, 1);
});

test('each payment has one change coin; others get the date Veil first saw them', async () => {
  const v = { txs: [send(0, 0), { ...send(1, 1), id: 'private-1' }], coins: [coin('n1'), coin('n2'), coin('n3', { tx: 5 }), coin('old')] };
  await link(v, { n1: 3, n2: 4, old: 0 });
  assert.equal(v.coins[0].tx, 0); assert.equal(v.coins[1].tx, null, 'a noticed balance change is not a payment'); assert.equal(v.coins[1].time, 400);
  assert.equal(v.coins[2].tx, 5, 'already explained'); assert.equal(v.coins[3].time, null, 'seen before Veil kept track');
});

const { arrivals } = require('../src/history'), C = (key, value) => ({ key, value }), names = (r) => r && [r.coins.map((c) => c.key).join(''), r.exact];
test('an increase is matched to the coins that arrived, only if there is one answer', () => {
  assert.deepEqual(names(arrivals(248, [C('a', 88), C('b', 160)])), ['ab', true]); assert.deepEqual(names(arrivals(248, [C('a', 88), C('b', 160), C('change', 91)])), ['ab', true], 'own change is left out');
  assert.deepEqual(names(arrivals(5, [C('a', 5)])), ['a', true]); assert.deepEqual(names(arrivals(5, [C('a', 5), C('b', 5)])), ['a', false], 'equal coins could be swapped');
  assert.equal(arrivals(10, [C('a', 10), C('b', 4), C('c', 6)]), null, 'one coin or two'); assert.equal(arrivals(9, [C('a', 5)]), null); assert.equal(arrivals(-5, [C('a', 5)]), null); assert.equal(arrivals(5, []), null);
  const many = Array.from({ length: 40 }, (_, i) => C('n' + i, i + 1)); assert.equal(arrivals(820, many).coins.length, 40); assert.equal(arrivals(819, many), null);
});
const wallet = (data, blocks) => { const w = new Wallet({}, { data, get(k, d) { return (this.data[k] ??= d); } }); w.chain = Array(blocks); return w; }, note = (nullifier, value_sats) => ({ nullifier, value_sats });
test('two private payments in one block become two rows', () => {
  const notes = [note('a', 88), note('b', 160), note('old', 7), note('chg', 91)], w = wallet({ privateSeen: { 'Note:a': 1631, 'Note:b': 1631, 'Note:old': 9, 'Note:chg': 1631 }, even: 1630 }, 1631), ev = [{ id: 1, delta: 7, height: null, time: 0 }];
  w.noteChange(ev, notes, 248, true); assert.deepEqual(ev.slice(1).map((e) => [e.id, e.delta, e.note, e.height]), [[2, 88, 'Note:a', 1630], [3, 160, 'Note:b', 1630]]);
  w.noteChange(ev, notes, 33, true); assert.equal(ev.at(-1).delta, 33); assert.equal(ev.at(-1).unsure, true); w.noteChange(ev, notes, -5, true); assert.equal(ev.at(-1).unsure, undefined);
});
test('a row that an older version combined is split once, and labels stay', () => {
  const notes = [note('a', 88), note('b', 160), note('chg', 91)], data = { privateSeen: { 'Note:a': 1631, 'Note:b': 1631, 'Note:chg': 1628 }, labels: { 'coin:Note:b': 'From Veil', 'tx:private-2': 'Both' } }, w = wallet(data, 1640);
  const ev = [{ id: 1, delta: 230, height: null, time: 0 }, { id: 2, delta: 248, height: 1630, time: 5 }]; w.splitEvents(ev, notes); const after = JSON.stringify([ev, data.labels]);
  assert.deepEqual(ev.map((e) => [e.id, e.delta, e.note, e.time]), [[1, 230, undefined, 0], [2, 88, 'Note:a', 5], [3, 160, 'Note:b', 5]]); assert.equal(data.labels['tx:private-2'], 'Both'); assert.equal(data.labels['tx:private-3'], 'From Veil');
  w.splitEvents(ev, notes); assert.equal(JSON.stringify([ev, data.labels]), after);
});
