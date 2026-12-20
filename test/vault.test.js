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
    fs.writeFileSync(file, 'hello\n'); assert.throws(() => vault.idOf(file), /not a zSide/);
  } finally { fs.rmSync(dir, { recursive: true }); }
});
