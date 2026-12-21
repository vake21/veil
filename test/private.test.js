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
