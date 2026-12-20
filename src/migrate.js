// Veil was called zSide Wallet. The first time Veil opens, it moves the old app folder and wallet folder to the new names.
// Nothing is moved while the old app is still running, or if Veil already has wallets of its own.
'use strict';
const fs = require('node:fs'), path = require('node:path');

function running(dir) { // the old app holds this lock while it runs: "host-pid"
  try { const pid = Number(fs.readlinkSync(path.join(dir, 'SingletonLock')).split('-').pop()); if (!pid) return false; process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function moveInto(from, to) { fs.mkdirSync(to, { recursive: true }); for (const f of fs.readdirSync(from)) if (!/^Singleton/.test(f) && !fs.existsSync(path.join(to, f))) fs.renameSync(path.join(from, f), path.join(to, f)); }

// oldData/newData: the app's own folders. oldWallets/newWallets: where the wallet files are kept. Returns what was done.
function migrate({ oldData, newData, oldWallets, newWallets }) {
  if (!fs.existsSync(path.join(oldData, 'wallets.json')) || fs.existsSync(path.join(newData, 'wallets.json'))) return '';
  if (running(oldData)) return 'old app still open';
  moveInto(oldData, newData);
  if (oldWallets && fs.existsSync(oldWallets) && !fs.existsSync(newWallets)) fs.renameSync(oldWallets, newWallets);
  const list = path.join(newData, 'wallets.json'), w = JSON.parse(fs.readFileSync(list, 'utf8'));
  for (const e of w.wallets || []) if (oldWallets && typeof e.file === 'string' && e.file.startsWith(oldWallets + path.sep)) e.file = newWallets + e.file.slice(oldWallets.length);
  fs.writeFileSync(list + '.tmp', JSON.stringify(w), { mode: 0o600 }); fs.renameSync(list + '.tmp', list);
  return 'moved';
}

module.exports = { migrate };
