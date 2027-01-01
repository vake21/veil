'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vault = require('../src/vault'), { Wallets } = require('../src/wallets');
const PW = 'practice otter violin gravel', wait = (ms) => new Promise((r) => setTimeout(r, ms));
const start = (home) => new Wallets({ home, folder: path.join(home, 'Veil Wallets'), network: 'regtest', binary: '/nowhere' });
// A wallet in use, with a keys folder that has moved on since the file was saved
async function inUse() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'veil-')), w = start(home), { id } = await w.add({ name: 'A', phrase: 'some words', password: PW, again: PW }), s = w.sessions.get(id);
  s.unpack(); fs.mkdirSync(path.join(s.work, 'wallet.mdb')); fs.writeFileSync(path.join(s.work, 'wallet.mdb/data.mdb'), 'keys 1'); s.store.data.height = 100; await s.lockAway(); assert.ok(!fs.existsSync(s.work));
  s.unpack(); fs.writeFileSync(path.join(s.work, 'wallet.mdb/data.mdb'), 'keys 2'); s.store.data.height = 120; s.store.data.made = [30, 25];
  return { home, w, id, s, file: w.entry(id).file };
}
test('after a crash the unpacked copy goes before a password is asked, and nothing saved is lost', async () => {
  const { home, id, s, file } = await inUse(); s.store.get('labels', {}).a = 'Coffee'; s.store.save(); await wait(1200); s.store.get('sent', []).push({ txid: 'x' }); s.store.save(); // a payment is saved at once
  assert.equal(JSON.parse((await vault.open(file, PW)).files['wallet-data.json']).sent.length, 1); clearTimeout(s.keeping);
  const w = start(home); await w.cleanUp(); assert.deepEqual(fs.readdirSync(path.join(home, 'open')), []); assert.equal(w.state(id), 'locked');
  assert.deepEqual(await w.unlock(id, PW), {}); const n = w.sessions.get(id); n.unpack(); const d = n.store.data;
  assert.equal(d.labels.a, 'Coffee'); assert.equal(d.sent.length, 1); assert.deepEqual(d.made, [30, 25]); assert.equal(d.height, 100, 'reads again from where the older keys folder stopped'); assert.equal(d.mend, true); assert.equal(fs.readFileSync(path.join(n.work, 'wallet.mdb/data.mdb'), 'utf8'), 'keys 1');
  delete d.mend; d.height = 130; await n.lockAway(); const f = JSON.parse((await vault.open(file, PW)).files['wallet-data.json']); assert.equal(f.open, undefined); assert.equal(f.height, 130); n.unpack(); assert.equal(n.store.data.mend, undefined, 'a normal close needs no repair'); clearTimeout(n.keeping);
});
test('the unpacked copy stays if the wallet file is not the one saved from it', async () => {
  for (const harm of [(f) => fs.rmSync(f), (f) => fs.appendFileSync(f, 'x'), (f) => fs.writeFileSync(f, 'broken'), (_f, s) => fs.rmSync(path.join(s.work, 'kept.json'))]) {
    const { home, s, file } = await inUse(); s.keep(); clearTimeout(s.keeping); harm(file, s); await start(home).cleanUp(); assert.equal(fs.readFileSync(path.join(s.work, 'wallet.mdb/data.mdb'), 'utf8'), 'keys 2', String(harm));
  }
});
test('a wallet file that cannot be read is never written over, and the copy in use stays', async () => {
  const { home, id, s, file } = await inUse(); s.keep(); clearTimeout(s.keeping); fs.writeFileSync(file, 'broken'); s.store.get('labels', {}).b = 'x'; s.keep(); assert.equal(fs.readFileSync(file, 'utf8'), 'broken'); assert.ok(!fs.existsSync(path.join(s.work, 'kept.json')));
  s.unpack(); assert.equal(s.base, null); s.keep(); clearTimeout(s.keeping); await start(home).cleanUp(); assert.ok(fs.existsSync(s.work)); assert.ok(id);
});
test('renaming and a new password while in use still allow the clean-up', async () => {
  const { home, w, id, s } = await inUse(); assert.deepEqual(w.rename(id, 'B'), {}); assert.deepEqual(await s.changePassword(PW, 'another otter violin gravel', 'another otter violin gravel'), {}); clearTimeout(s.keeping);
  const n = start(home); await n.cleanUp(); assert.deepEqual(fs.readdirSync(path.join(home, 'open')), []); assert.deepEqual(await n.unlock(id, 'another otter violin gravel'), {});
});
