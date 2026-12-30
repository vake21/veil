const test = require('node:test'), assert = require('node:assert'), { set, arrive, respell } = require('../src/labels');
// one payment received at A, one payment sent from it with change to C, and a private coin that arrived
const view = () => ({
  addrs: [{ addr: 'A' }, { addr: 'C' }, { addr: 'U' }],
  txs: [
    { i: 0, id: 't0', outs: [{ mine: true, addr: 'A' }] },
    { i: 1, id: 't1', outs: [{ mine: false, addr: 'X' }, { mine: true, addr: 'C' }] },
    { i: 2, id: 'private-1', outs: [] },
  ],
  coins: [{ key: 'k1', tx: 1, change: true, addr: 'C' }, { key: 'n1', tx: 2, change: false, addr: 'z' }],
});

test('a transaction label goes to its coins and addresses, like eCash Nest', () => {
  const l = set({}, view(), 'tx:t1', 'Rent'); assert.deepEqual(l, { 'tx:t1': 'Rent', 'coin:k1': 'Rent (change)', 'addr:C': 'Rent' });
  set(l, view(), 'tx:t1', 'Rent for May'); assert.equal(l['coin:k1'], 'Rent for May (change)', 'labels made this way follow'); assert.equal(l['addr:C'], 'Rent', 'an address keeps its label');
  set(l, view(), 'coin:k1', 'Mine'); set(l, view(), 'tx:t1', 'Rent again'); assert.equal(l['coin:k1'], 'Mine', 'a typed coin label is never replaced');
  assert.equal(set({}, view(), 'tx:private-1', 'Gift')['coin:n1'], 'Gift (received)');
});

test('a coin label goes to its transaction only if that has none', () => {
  assert.deepEqual(set({}, view(), 'coin:n1', 'From Sam'), { 'coin:n1': 'From Sam', 'tx:private-1': 'From Sam' });
  assert.equal(set({ 'tx:t1': 'Rent' }, view(), 'coin:k1', 'Spare')['tx:t1'], 'Rent');
});

test('an address label goes to the transactions that paid it', () => {
  assert.deepEqual(set({}, view(), 'addr:A', 'Shop'), { 'addr:A': 'Shop', 'tx:t0': 'Shop' });
  assert.deepEqual(set({}, view(), 'addr:U', 'Unused'), { 'addr:U': 'Unused' });
});

test('clearing a label removes only that label', () => {
  const l = set({}, view(), 'tx:t1', 'Rent'); set(l, view(), 'tx:t1', '  '); assert.deepEqual(l, { 'coin:k1': 'Rent (change)', 'addr:C': 'Rent' });
});

test('new transactions take the label of the address they paid, or pass on the one they were sent with, once', () => {
  const l = { 'addr:A': 'Shop', 'tx:t1': 'Rent' }, seen = new Set(), v = view();
  assert.equal(arrive(l, v, seen), true); assert.equal(l['tx:t0'], 'Shop'); assert.equal(l['coin:k1'], 'Rent (change)');
  delete l['tx:t0']; assert.equal(arrive(l, v, seen), false); assert.equal(l['tx:t0'], undefined, 'a label someone cleared stays cleared');
  v.txs.push({ i: 3, id: 't3', wait: true, outs: [{ mine: true, addr: 'A' }] }); arrive(l, v, seen); assert.equal(l['tx:t3'], undefined, 'waits until it is in a block');
});

test('labels of private addresses move to the new spelling, without losing any', () => {
  const { bech32m } = require('@scure/base'), at = (n, p) => 'addr:' + bech32m.encode(p, bech32m.toWords(Buffer.alloc(43, n)), 1000);
  const l = { [at(1, 't-shld')]: 'Savings', [at(2, 't-shld')]: 'Old', [at(2, 'shld')]: 'New', 'addr:t-shld1bad': 'Kept', 'addr:A': 'Shop', 'tx:t1': 'Rent' };
  const want = { [at(1, 'shld')]: 'Savings', [at(2, 'shld')]: 'New', 'addr:t-shld1bad': 'Kept', 'addr:A': 'Shop', 'tx:t1': 'Rent' };
  assert.deepEqual(respell(l), want); assert.deepEqual(respell(l), want, 'doing it again changes nothing');
});
