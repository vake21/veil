const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), { migrate } = require('../src/migrate');
const setup = () => { const t = fs.mkdtempSync(path.join(os.tmpdir(), 'veil-')), d = { oldData: path.join(t, 'zSide Wallet'), newData: path.join(t, 'Veil'), oldWallets: path.join(t, 'zSide Wallets'), newWallets: path.join(t, 'Veil Wallets') };
  fs.mkdirSync(path.join(d.oldData, 'chain'), { recursive: true }); fs.mkdirSync(d.oldWallets); fs.writeFileSync(path.join(d.oldWallets, 'a.zside'), 'x'); fs.writeFileSync(path.join(d.oldData, 'wallets.json'), JSON.stringify({ wallets: [{ id: 'bitwindow' }, { id: '1', file: path.join(d.oldWallets, 'a.zside') }] })); return d; };

test('the old folders move to the new names, and wallet paths follow', () => {
  const d = setup(); assert.equal(migrate(d), 'moved');
  assert.ok(fs.existsSync(path.join(d.newData, 'chain'))); assert.ok(fs.existsSync(path.join(d.newWallets, 'a.zside'))); assert.ok(!fs.existsSync(d.oldWallets));
  assert.equal(JSON.parse(fs.readFileSync(path.join(d.newData, 'wallets.json'))).wallets[1].file, path.join(d.newWallets, 'a.zside'));
  assert.equal(migrate(d), '', 'only once');
});

test('nothing moves while the old app runs, or when Veil already has wallets', () => {
  const d = setup(); fs.symlinkSync('host-' + process.pid, path.join(d.oldData, 'SingletonLock')); assert.equal(migrate(d), 'old app still open'); assert.ok(!fs.existsSync(d.newData));
  const e = setup(); fs.mkdirSync(e.newData); fs.writeFileSync(path.join(e.newData, 'wallets.json'), '{}'); assert.equal(migrate(e), ''); assert.ok(fs.existsSync(e.oldWallets));
});
