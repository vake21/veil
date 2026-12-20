'use strict';
const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), vault = require('../src/vault');
test('a wallet file opens only with its password, and notices any damage', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-')), file = path.join(dir, 'A.zside'), files = { 'wallet.mdb/data.mdb': Buffer.alloc(300000, 7), 'wallet-data.json': Buffer.from('{"labels":{"tx:1":"Coffee"}}'), 'first-start': Buffer.from('legal winner') };
  try {
    const key = await vault.newKey('correct horse'); vault.save(file, 'id-1', key, files); const raw = fs.readFileSync(file);
    assert.ok(!raw.includes('Coffee') && !raw.includes('legal winner') && !fs.existsSync(file + '.saving')); assert.equal(fs.statSync(file).mode & 0o777, 0o600); assert.equal(vault.idOf(file), 'id-1');
    const r = await vault.open(file, 'correct horse'); for (const n of Object.keys(files)) assert.ok(r.files[n].equals(files[n])); await assert.rejects(vault.open(file, 'correct horsf'), /not right/);
    vault.save(file, 'id-1', r.key, files); assert.notDeepEqual(fs.readFileSync(file), raw); // never the same encryption twice
    for (const at of [raw.length - 3, raw.indexOf(10) + 5, raw.indexOf('id-1') + 3]) { const bad = Buffer.from(raw); bad[at] ^= 1; fs.writeFileSync(file, bad); await assert.rejects(vault.open(file, 'correct horse')); }
    fs.writeFileSync(file, 'hello\n'); assert.throws(() => vault.idOf(file), /not a Veil wallet/);
    // a file from version 0.4.1, made with scrypt, still opens
    const salt = '01'.repeat(16), old = { kdf: { N: 2 ** 17, r: 8, p: 1, salt }, secret: require('node:crypto').scryptSync('correct horse', Buffer.from(salt, 'hex'), 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 }) };
    vault.save(file, 'id-1', old, files); const o = await vault.open(file, 'correct horse'); assert.ok(vault.outdated(o.key) && !vault.outdated(key) && o.files['first-start'].equals(files['first-start'])); await assert.rejects(vault.open(file, 'wrong'), /not right/);
    assert.equal((await require('../src/argon2')('practice password', { salt, passes: 10, memory: 262144, lanes: 4 })).toString('hex'), '5dedc950841e50841f8b07ea609dac948ef953a45e804c7e0d09040eb0dcc7b1'); // the answer OpenSSL gives
  } finally { fs.rmSync(dir, { recursive: true }); }
});
