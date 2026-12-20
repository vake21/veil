'use strict';
const test = require('node:test'), assert = require('node:assert'), { bech32m, bech32, base58 } = require('@scure/base');
const { plan, choose, buildPublic, toSats, publicAddress, privateAddress, mainScript } = require('../src/spend');
const PUB = base58.encode(Buffer.alloc(20, 7)), PRIV = bech32m.encode('t-shld', bech32m.toWords(Buffer.alloc(43, 9)), 1000), MAIN = bech32.encode('bc', [0, ...bech32.toWords(Buffer.alloc(20, 3))]);
const coin = (n, value, x = {}) => ({ key: 'k' + n, op: { Regular: { txid: String(n).repeat(64).slice(0, 64), vout: 0 } }, type: 'Public', value, addr: PUB, ready: true, ...x });
const data = { coins: [coin(1, 500000), coin(2, 200000), coin(3, 90000, { ready: false }), { key: 'n', type: 'Private', value: 300000, ready: true }] }, go = (kind, a, d = data) => plan(kind, { unit: 'sats', fee: '1000', feeUnit: 'sats', ...a }, d);
test('amounts are read exactly, never rounded', () => {
  for (const [t, u, v] of [['0.1', 'ECX', 10000000], ['1,234.56789012', 'ECX', 123456789012], ['.00000001', 'ECX', 1], ['20999999.99999999', 'ECX', 2099999999999999], ['1,000', 'sats', 1000], ['1.00', 'sats', 1]]) assert.equal(toSats(t, u), v, t);
  for (const [t, u] of [['0.000000001', 'ECX'], ['1.5', 'sats'], ['-1', 'ECX'], ['1e8', 'sats'], ['', 'ECX'], ['.', 'ECX'], ['1.2.3', 'ECX'], ['0x10', 'sats'], ['22000000', 'ECX']]) assert.equal(toSats(t, u), null, t);
});
test('addresses with mistakes are refused', () => {
  assert.equal(publicAddress(PUB), PUB); assert.equal(publicAddress(PUB + '1'), null); assert.equal(privateAddress(PRIV), PRIV); assert.equal(privateAddress(PRIV.slice(0, -1) + (PRIV.endsWith('q') ? 'p' : 'q')), null);
  assert.ok(mainScript(MAIN)); assert.equal(mainScript(MAIN.slice(0, -1) + (MAIN.endsWith('q') ? 'p' : 'q')), null); assert.equal(mainScript(PUB), null); assert.equal(mainScript(bech32.encode('tb', [0, ...bech32.toWords(Buffer.alloc(20, 3))])), null);
  assert.ok(mainScript('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2')); assert.match(go('send', { to: MAIN, amount: '1000' }).error, /eCash address/); assert.match(go('send', { to: 's98_' + PUB + '_000000', amount: '1000' }).error, /not a valid/);
});
test('plans add up and use only coins that are ready', () => {
  const p = go('send', { to: PUB, amount: '90000' }); assert.equal(p.error, ''); assert.deepEqual(p.coins.map((c) => c.key), ['k2']); assert.equal(p.change, 109000);
  assert.equal(go('send', { to: PUB, max: true }).amount, 699000); assert.match(go('send', { to: PUB, amount: '700000' }).error, /more than/);
  const q = go('send', { to: PUB, amount: '150000', coins: ['k1'] }); assert.deepEqual(q.coins.map((c) => c.key), ['k1']); assert.equal(q.change, 349000); assert.match(go('send', { to: PRIV, amount: '1000', coins: ['k1'] }).error, /public coins/);
  assert.equal(go('send', { to: PRIV, amount: '100000' }).warnings.length, 0); for (const [kind, x] of [['send', { to: PRIV }], ['shield', {}], ['unshield', {}]]) { const r = go(kind, { amount: '100000', fee: '5000', ...x }); assert.equal(r.fee, 1000, kind + ' always pays the standard fee'); assert.equal(r.warnings.length, 0); } assert.equal(go('send', { to: PUB, amount: '1000', fee: '5000' }).fee, 5000, 'public sends keep the chosen fee'); assert.match(go('send', { to: PRIV, amount: '400000' }).error, /more than/);
  const w = go('withdraw', { to: MAIN, max: true, coins: ['k2'] }); assert.equal(w.amount, 189000); assert.equal(w.change, 0); assert.match(go('withdraw', { to: MAIN, amount: '1000' }).error, /Pick/);
  assert.match(go('send', { to: PUB, amount: '1000', fee: '2000000' }).error, /mistake/); assert.match(go('send', { to: PUB, amount: '1000', fee: '0' }).error, /fee/);
  assert.match(go('shield', { amount: '300000' }, { coins: data.coins, locked: [{ key: 'x', value: 5, locked: true }] }).error, /last payment/);
});
test('automatic coin choice always covers the amount and prefers an exact match', () => {
  assert.deepEqual(choose([coin(1, 7), coin(2, 5), coin(3, 3)], 8).map((c) => c.value).sort(), [3, 5]);
  for (let r = 0; r < 300; r++) { const cs = Array.from({ length: 1 + (r % 25) }, (_, i) => ({ key: i, value: 1 + Math.floor(Math.random() * 1e6) })), all = cs.reduce((a, c) => a + c.value, 0), need = 1 + Math.floor(Math.random() * all), got = choose(cs, need); assert.equal(new Set(got).size, got.length); assert.ok(got.reduce((a, c) => a + c.value, 0) >= need); }
  assert.deepEqual(choose([coin(1, 5)], 6), []);
});
test('a transaction never pays more than planned', () => {
  const t = buildPublic({ coins: [coin(1, 1000)], outputs: [{ address: PUB, content: { Value: 600 } }], fee: 100, changeAddress: PUB }); assert.deepEqual(t.outputs.map((o) => o.content.Value), [600, 300]);
  const bad = (x) => assert.throws(() => buildPublic({ coins: [coin(1, 1000)], outputs: [{ address: PUB, content: { Value: 600 } }], fee: 100, changeAddress: PUB, ...x }));
  bad({ fee: 500 }); bad({ fee: 0 }); bad({ coins: [coin(1, 1000), coin(1, 1000)] }); bad({ coins: [] });
});
