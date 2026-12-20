// A wallet file: everything that belongs to one wallet (its keys, labels and history), encrypted with its password.
// Layout: one line of JSON with the settings, then the AES-256-GCM encrypted, compressed contents.
'use strict';
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib'), { scrypt, randomBytes, createCipheriv, createDecipheriv } = require('node:crypto');
const KDF = { N: 2 ** 17, r: 8, p: 1 }, EXT = '.zside';

const derive = (password, kdf) => new Promise((ok, no) => scrypt(String(password).normalize('NFKC'), Buffer.from(kdf.salt, 'hex'), 32, { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 256 * kdf.N * kdf.r }, (e, k) => (e ? no(e) : ok(k))));
async function newKey(password) { const kdf = { ...KDF, salt: randomBytes(16).toString('hex') }; return { kdf, secret: await derive(password, kdf) }; }

// files: { name: Buffer }
function pack(files) { const names = Object.keys(files), head = Buffer.from(JSON.stringify(names.map((n) => [n, files[n].length]))), size = Buffer.alloc(4); size.writeUInt32BE(head.length); return zlib.gzipSync(Buffer.concat([size, head, ...names.map((n) => files[n])])); }
function unpack(buf) { const b = zlib.gunzipSync(buf), n = b.readUInt32BE(0); let at = 4 + n; const files = {}; for (const [name, len] of JSON.parse(b.subarray(4, at))) { files[name] = Buffer.from(b.subarray(at, at + len)); at += len; } return files; }

function read(file) {
  const raw = fs.readFileSync(file), end = raw.subarray(0, 2000).indexOf(10); let head; try { head = JSON.parse(raw.subarray(0, end)); } catch { /* not ours */ }
  const k = head?.kdf; if (head?.app !== 'zSide Wallet' || !/^[\w-]{1,64}$/.test(head.id) || !k || !(k.N <= 2 ** 20 && k.r <= 16 && k.p <= 4)) throw new Error('That is not a zSide Wallet file.');
  if (head.version !== 1) throw new Error('This wallet file was made by a newer version of zSide Wallet.');
  return { head, line: raw.subarray(0, end + 1), body: raw.subarray(end + 1) };
}
function decrypt({ head, line, body }, secret) { const d = createDecipheriv('aes-256-gcm', secret, Buffer.from(head.iv, 'hex')); d.setAAD(line); d.setAuthTag(body.subarray(-16)); return unpack(Buffer.concat([d.update(body.subarray(0, -16)), d.final()])); }

const idOf = (file) => read(file).head.id;
async function open(file, password) {
  const r = read(file), key = { kdf: r.head.kdf, secret: await derive(password, r.head.kdf) };
  try { return { id: r.head.id, key, files: decrypt(r, key.secret) }; } catch { throw new Error('That password is not right.'); }
}
const load = (file, key) => decrypt(read(file), key.secret);

// Written next to the old file, read back and compared, and only then put in its place
function save(file, id, key, files) {
  const iv = randomBytes(12), line = Buffer.from(JSON.stringify({ app: 'zSide Wallet', version: 1, id, kdf: key.kdf, iv: iv.toString('hex') }) + '\n'), c = createCipheriv('aes-256-gcm', key.secret, iv); c.setAAD(line);
  const out = Buffer.concat([line, c.update(pack(files)), c.final(), c.getAuthTag()]), tmp = file + '.saving'; fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(tmp, 'w', 0o600); try { fs.writeFileSync(fd, out); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  const back = decrypt(read(tmp), key.secret); for (const n of Object.keys(files)) if (!back[n]?.equals(files[n])) throw new Error('The wallet file could not be saved correctly.');
  fs.renameSync(tmp, file);
}
module.exports = { EXT, newKey, open, load, save, idOf };
