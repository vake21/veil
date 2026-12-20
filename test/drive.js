// Test only (ZSIDE_SHOT=folder): clicks through every page of the real app and saves pictures.
'use strict';
const fs = require('node:fs'), path = require('node:path');
module.exports = (win, app) => {
  const dir = process.env.ZSIDE_SHOT, log = [], js = (c) => win.webContents.executeJavaScript(c), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log.push(e.message); });
  const shot = async (n) => { await wait(350); fs.writeFileSync(path.join(dir, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const click = (text) => js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b) return 'no button ' + ${JSON.stringify(text)}; b.click(); return ''; })()`).then((r) => r && log.push(r));
  win.webContents.once('did-finish-load', async () => {
    try {
      for (let i = 0; i < 100 && !(await js('window.ready === true')); i++) await wait(200);
      await shot('transactions');
      await js(`(() => { const i = document.querySelector('tbody input'); i.focus(); i.value = 'Test label'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(200);
      log.push('label kept, focus kept: ' + await js(`document.querySelector('tbody input').value === 'Test label' && document.activeElement === document.querySelector('tbody input')`));
      await js(`document.querySelector('tbody tr input').click()`); log.push('label click stays on list: ' + await js(`state.view === 'txs'`));
      const n = await js('data.txs.length'); for (let i = 0; i < n; i++) { await js(`document.querySelectorAll('tbody tr')[${i}].click()`); if (!(await js(`state.view === 'tx'`))) log.push('row ' + i + ' did not open'); if (i < 4) await shot('tx' + i); await click('Back to Transactions'); }
      await js(`document.querySelectorAll('thead button')[3].click()`); log.push('sort by value: ' + await js(`JSON.stringify(state.sort.txs)`));
      for (const [b, f] of [['UTXOs', 'utxos'], ['Addresses', 'addresses'], ['Receive', 'receive'], ['Deposit / Withdraw', 'deposit'], ['Send', 'send'], ['Privacy', 'privacy'], ['Settings', 'settings']]) { await click(b); await wait(500); await shot(f); }
      await click('My own node'); await shot('own'); await click('Public server'); await shot('public'); await click('BitWindow');
      log.push('sideways scroll: ' + await js('document.documentElement.scrollWidth > innerWidth'));
    } catch (e) { log.push('FAILED ' + e.stack); }
    fs.writeFileSync(path.join(dir, 'log.txt'), log.join('\n')); app.exit();
  });
};
