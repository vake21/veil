'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), { Updates, newer, read } = require('../src/update');
const release = (tag_name, body = '', more = {}) => ({ tag_name, body, html_url: 'https://evil.example/', ...more });
const make = (answer, version = '0.5.41', data = {}) => { const u = { calls: [], changes: 0, time: 1e12 }; u.store = { data, get(k, d) { return (data[k] ??= d); }, save() { u.saves = (u.saves || 0) + 1; } }; u.it = new Updates({ version, store: u.store, now: () => u.time, changed: () => u.changes++, fetch: async (url, o) => { u.calls.push([url, o]); const a = typeof answer === 'function' ? answer() : answer; if (a instanceof Error) throw a; return { status: a.status || 200, ok: !a.status, json: async () => a }; } }); return u; };
test('versions are compared as numbers', () => { for (const [a, b, x] of [['0.5.10', '0.5.9', true], ['0.6.0', '0.5.99', true], ['1.0.0', '0.9.9', true], ['0.5.41', '0.5.41', false], ['0.5.9', '0.5.10', false]]) assert.equal(newer(a, b), x, a + ' ' + b); });
test('only proper releases count', () => {
  for (const r of [null, {}, release('nightly'), release('v1.2'), release('v1.2.3/../../x'), release('v1.2.3-beta'), release('v9.9.9', '', { draft: true }), release('v9.9.9', '', { prerelease: true })]) assert.equal(read(r), null);
  const r = read(release('v0.6.0', '## New\r\n- **Faster** [start](https://x.example)\n\nUrgent: update before block 5,000.\n')); assert.equal(r.version, '0.6.0'); assert.equal(r.notes, 'New\n\u2022 Faster start\n\nUrgent: update before block 5,000.'); assert.equal(r.urgent, 'update before block 5,000.');
  assert.equal(read(release('v0.6.0', 'Nothing urgent: just fixes')).urgent, '');
});
test('a newer release gives a notice, which is kept and goes away after the update', async () => {
  const u = make(release('v0.6.0', 'x')); assert.equal(u.it.notice, null); assert.equal((await u.it.check()).latest, '0.6.0'); assert.equal(u.changes, 1); assert.equal(u.it.page, 'https://github.com/vake21/veil/releases/tag/v0.6.0');
  await u.it.check(); assert.equal(u.changes, 1); assert.equal(make(null, '0.5.41', u.store.data).it.notice.version, '0.6.0'); assert.equal(make(null, '0.6.0', u.store.data).it.notice, null);
});
test('the same or an older release gives none, and neither does no release at all', async () => { for (const a of [release('v0.5.41'), release('v0.5.9'), { status: 404 }]) { const u = make(a), r = await u.it.check(); assert.equal(r.latest, null); assert.equal(r.error, undefined); assert.equal(u.changes, 0); } });
test('looks once a day, again after a failure, and never by itself when switched off', async () => {
  let bad = true; const u = make(() => (bad ? new Error('offline') : release('v0.6.0'))); assert.match((await u.it.tick()).error, /GitHub/); assert.ok(u.it.due()); bad = false; await u.it.tick(); assert.equal(u.calls.length, 2); assert.equal(u.it.tick(), null);
  bad = true; await u.it.check(); assert.equal(u.it.notice.version, '0.6.0', 'a failure keeps what was known'); u.time += 25 * 3600 * 1000; u.it.setAuto(false); assert.equal(u.it.tick(), null); assert.equal(u.calls.length, 3);
});
test('the question says nothing about the user', async () => { const u = make(release('v0.6.0')); await u.it.check(); const [url, o] = u.calls[0]; assert.equal(url, 'https://api.github.com/repos/vake21/veil/releases/latest'); assert.deepEqual(o.headers, { accept: 'application/vnd.github+json', 'user-agent': 'Veil' }); assert.equal(o.credentials, 'omit'); });
