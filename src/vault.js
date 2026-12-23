// A wallet file: everything that belongs to one wallet (its keys, labels and history), encrypted with its password.
// Layout: one line of JSON with the settings, then the AES-256-GCM encrypted, compressed contents.
'use strict';
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), { scrypt, createHash, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const EXT = '.zside', argon2 = require('./argon2');
// Argon2id with the settings Sparrow Wallet uses: 256 MB of memory, 10 passes, 4 lanes. Files from version 0.4.1 and before used scrypt.
const KDF = { name: 'argon2id', memory: 256 * 1024, passes: 10, lanes: 4 };
const known = (k) => (k?.name === 'argon2id' ? k.memory >= 1024 && k.memory <= 2 ** 20 && k.passes >= 1 && k.passes <= 64 && k.lanes >= 1 && k.lanes <= 16 : k && !k.name && k.N <= 2 ** 20 && k.r <= 16 && k.p <= 4) && /^[0-9a-f]{32}$/.test(k.salt);

function derive(password, kdf) {
  const text = String(password).normalize('NFKC'); if (kdf.name) return argon2(text, kdf);
  return new Promise((ok, no) => scrypt(text, Buffer.from(kdf.salt, 'hex'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r }, (e, k) => (e ? no(e) : ok(k))));
}
async function newKey(password) { const kdf = { ...KDF, salt: randomBytes(16).toString('hex') }; return { kdf, secret: await derive(password, kdf) }; }
const outdated = (key) => Object.keys(KDF).some((n) => key.kdf[n] !== KDF[n]);

// files: { name: Buffer }
function pack(files) { const names = Object.keys(files), head = Buffer.from(JSON.stringify(names.map((n) => [n, files[n].length]))), size = Buffer.alloc(4); size.writeUInt32BE(head.length); return zlib.gzipSync(Buffer.concat([size, head, ...names.map((n) => files[n])])); }
function unpack(buf) { const b = zlib.gunzipSync(buf), n = b.readUInt32BE(0); let at = 4 + n; const files = {}; for (const [name, len] of JSON.parse(b.subarray(4, at))) { files[name] = Buffer.from(b.subarray(at, at + len)); at += len; } return files; }

function read(file) {
  const raw = fs.readFileSync(file), end = raw.subarray(0, 2000).indexOf(10); let head; try { head = JSON.parse(raw.subarray(0, end)); } catch { /* not ours */ }
  if (!['Veil', 'zSide Wallet'].includes(head?.app) || !/^[\w-]{1,64}$/.test(head.id)) throw new Error('That is not a Veil wallet file.');
  if (![1, 2].includes(head.version) || !known(head.kdf)) throw new Error('This wallet file was made by a newer version of Veil.');
  return { head, line: raw.subarray(0, end + 1), body: raw.subarray(end + 1) };
}
function decrypt({ head, line, body }, secret) { const d = createDecipheriv('aes-256-gcm', secret, Buffer.from(head.iv, 'hex')); d.setAAD(line); d.setAuthTag(body.subarray(-16)); return unpack(Buffer.concat([d.update(body.subarray(0, -16)), d.final()])); }

const idOf = (file) => read(file).head.id;
// Tells whether a file is still exactly the one that was saved, without its password
const print = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
async function open(file, password) {
  const r = read(file), key = { kdf: r.head.kdf, secret: await derive(password, r.head.kdf) };
  try { return { id: r.head.id, key, files: decrypt(r, key.secret) }; } catch { throw new Error('That password is not right.'); }
}
const load = (file, key) => decrypt(read(file), key.secret);

// Written next to the old file, read back and compared, and only then put in its place
function save(file, id, key, files) {
  const iv = randomBytes(12), line = Buffer.from(JSON.stringify({ app: 'Veil', version: key.kdf.name ? 2 : 1, id, kdf: key.kdf, iv: iv.toString('hex') }) + '\n'), c = createCipheriv('aes-256-gcm', key.secret, iv); c.setAAD(line);
  const out = Buffer.concat([line, c.update(pack(files)), c.final(), c.getAuthTag()]), tmp = file + '.saving'; fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(tmp, 'w', 0o600); try { fs.writeFileSync(fd, out); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const back = decrypt(read(tmp), key.secret); for (const n of Object.keys(files)) if (!back[n]?.equals(files[n])) throw new Error('The wallet file could not be saved correctly.');
  fs.renameSync(tmp, file);
}
module.exports = { EXT, newKey, outdated, open, load, save, idOf, print };
