'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vault = require('../src/vault'), phrase = require('../src/phrase'), { strength } = require('../src/password'), { Wallets } = require('../src/wallets');
const PW = 'practice otter violin gravel', NEW = 'another otter violin gravel';
const start = (home) => new Wallets({ home, folder: path.join(home, 'Veil Wallets'), network: 'regtest', binary: '/nowhere' }), temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'veil-'));
// What the node does on its first start: it turns the words into a seed, keeps that, and the file with the words goes
const use = async (s, words) => { s.unpack(); fs.mkdirSync(path.join(s.work, 'wallet.mdb'), { recursive: true }); fs.writeFileSync(path.join(s.work, 'wallet.mdb/data.mdb'), Buffer.concat([Buffer.alloc(5000, 7), phrase.seed(words), Buffer.alloc(900)])); fs.rmSync(path.join(s.work, 'first-start'), { force: true }); };
const unpacked = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile()).map((f) => fs.readFileSync(f).toString('latin1')).join('\n');

test('a password is required, and only a strong one is accepted', async () => {
  const w = start(temp()), add = (password, again = password) => w.add({ name: 'Savings', phrase: phrase.create(), password, again });
  assert.match((await add('')).error, /Choose a password/); assert.match((await add(undefined)).error, /Choose a password/);
  for (const p of ['short', 'password123', 'Password1!', 'qwertyuiop123', 'aaaaaaaaaaaaaaaa', 'Savings2027!', 'john1987smith']) assert.match((await add(p)).error, /not strong enough/, p);
  assert.match((await add(PW, PW + 'x')).error, /not the same/); assert.equal(w.list.length, 1, 'nothing was made'); const r = await add(PW); assert.ok(r.id);
  const s = w.sessions.get(r.id); assert.match((await s.changePassword(PW, 'password123', 'password123')).error, /not strong enough/); assert.deepEqual(await s.changePassword(PW, NEW, NEW), {});
  for (const p of ['kX9#mQ2vLp7w', 'otter violin gravel sunday']) assert.equal(strength(p).ok, true, p);
});
test('the recovery phrase is shown only for the password, and is never unpacked', async () => {
  const home = temp(), w = start(home), words = phrase.create(), { id } = await w.add({ name: 'A', phrase: words, password: PW, again: PW }), s = w.sessions.get(id), file = w.entry(id).file, shown = async (x, p = PW) => (await x.words(p)).words?.join(' ');
  assert.equal(await shown(s), words); await use(s, words); assert.ok(!unpacked(s.work).includes(words)); assert.equal(await shown(s), words);
  const no = await s.words('wrong'); assert.match(no.error, /not right/); assert.equal(no.words, undefined);
  s.store.get('labels', {}).a = 'x'; s.keep(); clearTimeout(s.keeping); assert.equal(await shown(s), words, 'after saving while in use'); await s.lockAway(); assert.equal(await shown(s), words, 'after closing'); s.saveData(); assert.equal(await shown(s), words);
  await s.changePassword(PW, NEW, NEW); assert.equal(await shown(s, NEW), words, 'after a new password'); assert.ok((await s.words(PW)).error); assert.ok(!fs.readFileSync(file).toString('latin1').includes(words.split(' ')[0] + ' ' + words.split(' ')[1]));
  const n = start(home); await n.unlock(id, NEW); assert.equal(await shown(n.sessions.get(id), NEW), words, 'after a restart'); assert.match((await n.session('bitwindow').words('')).error, /BitWindow/);
});
test('an older wallet takes its phrase afterwards, but not the one of another wallet', async () => {
  const w = start(temp()), words = phrase.create(), { id } = await w.add({ name: 'A', phrase: words, password: PW, again: PW }), s = w.sessions.get(id), file = w.entry(id).file; await use(s, words); await s.lockAway();
  const { 'recovery-phrase': _, ...old } = vault.load(file, s.key); vault.save(file, id, s.key, old); // as made by 0.5.31
  for (const inUse of [false, true]) { if (inUse) s.unpack(); assert.deepEqual(await s.words(PW), { missing: true }); assert.match((await s.words('wrong')).error, /not right/); assert.match((await s.addWords(PW, phrase.create())).error, /different wallet/); assert.match((await s.addWords('wrong', words)).error, /not right/); assert.match((await s.addWords(PW, 'one two')).error, /12 words/); assert.deepEqual(await s.words(PW), { missing: true }); }
  assert.deepEqual(await s.addWords(PW, '  ' + words.toUpperCase() + ' '), { words: words.split(' ') }); assert.ok(!unpacked(s.work).includes(words)); s.store.get('labels', {}).a = 'x'; s.keep(); clearTimeout(s.keeping); await s.lockAway();
  const f = vault.load(file, s.key); assert.equal(f['recovery-phrase'].toString(), words); assert.ok(f['wallet.mdb/data.mdb'].equals(old['wallet.mdb/data.mdb'])); assert.equal(JSON.parse(f['wallet-data.json']).labels.a, 'x');
});
