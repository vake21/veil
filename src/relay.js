// Stands between our zSide nodes and an enforcer on the internet. The node gives up, and starts over, at the first
// failed request out of about a thousand. This asks again instead, so a short hiccup goes unnoticed.
// It only listens on this computer, and only ever talks to the one enforcer it was made for.
'use strict';
const http2 = require('node:http2');
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), DROP = new Set([':status', 'connection', 'transfer-encoding', 'date', 'server']);
const ONE_ANSWER = /\/(GetBlockInfo|GetBlockHeaderInfo|GetChainTip|GetChainInfo|GetBmmHStarCommitment|GetTwoWayPegData)$/, WINDOW = 8 * 1024 * 1024;

async function relay(target, { tries = 12, pause = 500, quiet = 30000 } = {}) {
  const { origin, pathname } = new URL(target), base = pathname.replace(/\/$/, ''); let up = null;
  const session = () => {
    if (up && !up.closed && !up.destroyed) return up;
    const s = up = http2.connect(origin, { settings: { initialWindowSize: WINDOW } }), drop = () => { if (up === s) up = null; };
    s.on('connect', () => s.setLocalWindowSize(WINDOW)); s.on('error', drop); s.on('close', drop); s.on('goaway', drop); s.setTimeout(120000, () => { drop(); s.close(); }); return s;
  };
  // One try. An answer is handed over once it is complete, a stream of events as it comes.
  const ask = (headers, body, whole, down) => new Promise((ok, no) => {
    const r = session().request(headers); let head, trailers = {}, started = false; const parts = [];
    const fail = (e) => { clearTimeout(timer); r.close(http2.constants.NGHTTP2_CANCEL); if (started) down.close(http2.constants.NGHTTP2_INTERNAL_ERROR); else no(e); };
    let timer = setTimeout(() => fail(new Error('no answer')), quiet);
    const left = () => { clearTimeout(timer); r.close(http2.constants.NGHTTP2_CANCEL); ok(null); }; down.once('close', left);
    r.on('response', (h) => {
      if (h[':status'] !== 200) return fail(new Error('status ' + h[':status'])); head = h;
      if (!whole) { clearTimeout(timer); started = true; if (down.destroyed) return; down.respond(clean(h), { waitForTrailers: true }); down.on('wantTrailers', () => down.sendTrailers(clean(trailers))); }
    });
    r.on('trailers', (t) => { trailers = t; });
    r.on('data', (d) => { if (whole) { parts.push(d); timer.refresh(); } else if (!down.destroyed && !down.write(d)) { r.pause(); down.once('drain', () => r.resume()); } });
    r.on('error', fail);
    r.on('end', () => {
      clearTimeout(timer); if (!head) return fail(new Error('no answer')); down.off('close', left); if (!whole) { if (!down.destroyed) down.end(); return ok(null); }
      const code = trailers['grpc-status'] ?? head['grpc-status']; if (code === undefined || code === '14') return fail(new Error('unavailable')); ok({ head, trailers, body: Buffer.concat(parts) });
    });
    r.end(body);
  });
  const clean = (h) => Object.fromEntries(Object.entries(h).filter(([k]) => !DROP.has(k)));

  const server = http2.createServer({ settings: { initialWindowSize: WINDOW } });
  server.on('sessionError', () => {});
  server.on('stream', async (down, h) => {
    down.on('error', () => {}); const parts = []; for await (const d of down) parts.push(d);
    const headers = { ...clean(h), ':method': h[':method'], ':path': base + h[':path'], ':scheme': origin.split(':')[0], ':authority': new URL(origin).host }, body = Buffer.concat(parts), whole = ONE_ANSWER.test(h[':path']);
    for (let i = 1; !down.destroyed; i++) {
      try {
        const a = await ask(headers, body, whole, down); if (!a || down.destroyed) return;
        down.respond(clean(a.head), { waitForTrailers: true }); down.on('wantTrailers', () => down.sendTrailers(clean(a.trailers))); down.end(a.body); return;
      } catch (e) {
        if (down.destroyed || down.headersSent) return;
        if (i >= tries) { down.respond({ ':status': 200, 'content-type': 'application/grpc', 'grpc-status': '14', 'grpc-message': encodeURIComponent('enforcer: ' + e.message) }, { endStream: true }); return; }
        await wait(Math.min(10000, pause * i));
      }
    }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  const open = new Set(); server.on('session', (s) => { open.add(s); s.on('close', () => open.delete(s)); });
  return { url: 'http://127.0.0.1:' + server.address().port, close: () => { server.close(); for (const s of open) s.destroy(); up?.destroy(); } };
}

// One relay for each enforcer on the internet. One on this computer needs none.
const made = new Map();
function through(address) { if (!address.startsWith('https:')) return address; if (!made.has(address)) { const r = relay(address); made.set(address, r); r.catch(() => made.delete(address)); } return made.get(address).then((r) => r.url); }
module.exports = { relay, through };
