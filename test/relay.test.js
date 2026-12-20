'use strict';
const test = require('node:test'), assert = require('node:assert'), http2 = require('node:http2'), { relay } = require('../src/relay');
const V = '/cusf.mainchain.v1.ValidatorService/';
async function setup(t, onStream, options) {
  const s = http2.createServer(), all = new Set(); s.on('session', (x) => all.add(x)); s.on('stream', (st, h) => { st.on('error', () => {}); onStream(st, h); }); await new Promise((r) => s.listen(0, '127.0.0.1', r));
  const r = await relay('http://127.0.0.1:' + s.address().port + '/enforcer', { pause: 5, ...options }), c = http2.connect(r.url); t.after(() => { c.destroy(); r.close(); for (const x of all) x.destroy(); s.close(); });
  return (path, body = 'q') => new Promise((ok, no) => { const q = c.request({ ':method': 'POST', ':path': V + path, 'content-type': 'application/grpc', te: 'trailers' }); let head, tr, out = ''; q.on('response', (h) => { head = h; }); q.on('trailers', (x) => { tr = x; }); q.on('data', (d) => { out += d; }); q.on('error', no); q.on('end', () => ok({ head, tr, out })); q.end(body); });
}
const good = (st, text) => { st.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true }); st.on('wantTrailers', () => st.sendTrailers({ 'grpc-status': '0' })); st.end(text); };

test('asks again after every kind of hiccup, and the node gets one clean answer', async (t) => {
  let n = 0, path; const ask = await setup(t, (st, h) => {
    path = h[':path']; n++;
    if (n === 1) { st.respond({ ':status': 502 }); st.end('bad gateway'); } else if (n === 2) { st.session.destroy(); } // server gone
    else if (n === 3) { st.respond({ ':status': 200, 'grpc-status': '14' }, { endStream: true }); } else if (n === 4) { st.respond({ ':status': 200 }); st.write('half'); setTimeout(() => st.close(2), 10); } // cut off halfway
    else good(st, 'x'.repeat(400000));
  });
  const a = await ask('GetBlockInfo'); assert.equal(a.out.length, 400000); assert.equal(a.tr['grpc-status'], '0'); assert.equal(n, 5); assert.equal(path, '/enforcer' + V + 'GetBlockInfo');
});
test('passes on a real error without asking again', async (t) => {
  let n = 0; const ask = await setup(t, (st) => { n++; st.respond({ ':status': 200, 'grpc-status': '5', 'grpc-message': 'not found' }, { endStream: true }); });
  const a = await ask('GetBlockInfo'); assert.equal(a.head['grpc-status'], '5'); assert.equal(n, 1);
});
test('gives up in the end', async (t) => {
  let n = 0; const ask = await setup(t, (st) => { n++; st.respond({ ':status': 502 }, { endStream: true }); }, { tries: 3 });
  const a = await ask('GetChainTip'); assert.equal(a.head['grpc-status'], '14'); assert.equal(n, 3);
});
test('passes events on as they come', async (t) => {
  const ask = await setup(t, (st) => { st.respond({ ':status': 200 }, { waitForTrailers: true }); st.on('wantTrailers', () => st.sendTrailers({ 'grpc-status': '0' })); st.write('a'); setTimeout(() => st.end('b'), 60); });
  const a = await ask('SubscribeEvents'); assert.equal(a.out, 'ab'); assert.equal(a.tr['grpc-status'], '0');
});
