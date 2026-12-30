'use strict';
const test = require('node:test'), assert = require('node:assert'), { bech32m, bech32, base58 } = require('@scure/base');
const { plan, linkRisk, choose, buildPublic, toSats, publicAddress, privateAddress, newSpelling, oldSpelling, mainScript } = require('../src/spend');
const PUB = base58.encode(Buffer.alloc(20, 7)), PRIV = bech32m.encode('shld', bech32m.toWords(Buffer.alloc(43, 9)), 1000), MAIN = bech32.encode('bc', [0, ...bech32.toWords(Buffer.alloc(20, 3))]);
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
test('private addresses are taken in the new spelling (shld1) and the old one (t-shld1)', () => {
  const words = bech32m.toWords(Buffer.alloc(43, 9)), OLD = bech32m.encode('t-shld', words, 1000);
  assert.match(PRIV, /^shld1/); assert.match(OLD, /^t-shld1/);
  for (const a of [PRIV, OLD, OLD.toUpperCase()]) { const p = go('send', { to: ' ' + a + ' ', amount: '1000' }); assert.equal(p.error, ''); assert.equal(p.to, PRIV); assert.equal(p.usesPrivate, true); assert.equal(p.fee, 1000); }
  assert.equal(oldSpelling(PRIV), OLD); assert.equal(oldSpelling(OLD), OLD); assert.equal(newSpelling(OLD), PRIV); assert.equal(newSpelling(PRIV), PRIV); assert.equal(newSpelling(PUB), PUB);
  const off = (a) => a.slice(0, -1) + (a.endsWith('q') ? 'p' : 'q');
  for (const a of [off(PRIV), off(OLD), 't-' + PRIV, OLD.slice(2), bech32m.encode('shld', bech32m.toWords(Buffer.alloc(42, 9)), 1000)]) assert.match(go('send', { to: a, amount: '1000' }).error, /mistake/);
  assert.equal(privateAddress(bech32m.encode('zs', words, 1000)), null);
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
test('making coins public warns when it could be matched to coins made private', async () => {
  const now = 1.8e9, day = 86400, E = 1e8, hid = (amount, ago) => ({ type: 'Public → Private', amount, time: ago === null ? null : now - ago * day }), pub = (amount, ago) => ({ type: 'Private → Public', amount, fee: 1000, time: now - ago * day });
  const risk = (n, txs, avail = E / 2) => linkRisk(n, 1000, avail, txs, now), half = hid(E / 2, 2), max = E / 2 - 1000;
  assert.match(risk(max, [half]), /You made 0\.5 ECX private on \w+ \d+\..*such as 0\.2 ECX/); assert.match(risk(0.495 * E, [half]), /almost the same/);
  assert.equal(risk(0.2 * E, [half]), ''); assert.match(risk(0.29998 * E, [half, pub(0.2 * E, 1)]), /Together with.*almost the 0\.5 ECX/); assert.equal(risk(0.29998 * E, [pub(0.2 * E, 3), half]), '', 'earlier than the shield');
  assert.match(risk(0.2 * E, [hid(E / 2, 0.5)]), /less than a day/); assert.match(risk(0.2 * E, [hid(E / 2, null)]), /less than a day/); assert.match(risk(max, [hid(E / 2, null)]), /almost the same/);
  assert.equal(risk(max, [hid(E / 2, 31)]), ''); assert.equal(risk(max, []), ''); assert.equal(linkRisk(max, 1000, E, undefined), '');
  assert.doesNotMatch(risk(1000, [hid(2000, 2)], 2000), /such as/); assert.doesNotMatch(risk(max, [half, hid(0.2 * E, 3)]), /such as 0\.2 /);
});
test('the note is on the review only, and only when making coins public', async () => {
  const { Wallet } = require('../src/wallet'), w = new Wallet({}, {}), t = Math.floor(Date.now() / 1000) - 2 * 86400, s = { ...data, txs: [{ type: 'Public → Private', amount: 300000, time: t }, { type: 'Private', amount: 5, time: t }] }, a = { amount: '299000', unit: 'sats', fee: '1000', feeUnit: 'sats' };
  w.last = s; assert.deepEqual(w.preview('unshield', a).warnings, []); const p = await w.prepare('unshield', a, async () => s); assert.equal(p.error, ''); assert.equal(p.warnings.length, 1); assert.match(p.warnings[0], /linked to you/); assert.ok(p.id);
  for (const [kind, x] of [['shield', {}], ['send', { to: PUB }], ['send', { to: PRIV }], ['withdraw', { to: MAIN, coins: ['k1'] }]]) assert.deepEqual((await w.prepare(kind, { ...a, ...x }, async () => s)).warnings, [], kind);
});
