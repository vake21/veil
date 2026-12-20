// Test only, on a private practice chain: creates, uses, reopens and restores wallets by clicking through the app.
'use strict';
// The screen can refuse a picture for a moment, which says nothing about the app
const picture = async (c) => { for (let i = 0; i < 4; i++) try { return (await c.capturePage()).toPNG(); } catch { await new Promise((r) => setTimeout(r, 400)); } return Buffer.alloc(0); };
const fs = require('node:fs'), path = require('node:path');
module.exports = ({ win, app, views, wallets }) => {
  if (process.env.ZSIDE_NET !== 'regtest') throw new Error('Practice chain only');
  const dir = process.env.ZSIDE_SHOT, stage = process.env.ZSIDE_STAGE, log = [], wait = (ms) => new Promise((r) => setTimeout(r, ms)), memo = path.join(dir, 'memo.json'), helper = path.join(dir, '..', 'reg', 'lib.mjs');
  const shell = (c) => win.webContents.executeJavaScript(c), watch = (c, n) => c.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log.push('CONSOLE ' + n + ' ' + e.message); });
  const press = (run, text) => run(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b || b.disabled) return false; b.click(); return true; })()`).then(async (ok) => { if (!ok) log.push('NO BUTTON ' + text); await wait(400); });
  const put = (run, sel, v) => run(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); i.focus(); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`).then(() => wait(300));
  const shot = async (c, n) => { await wait(300); fs.writeFileSync(path.join(dir, n + '.png'), await picture(c)); };
  const menuNew = async () => { require('electron').Menu.getApplicationMenu().items.find((m) => m.label === 'File').submenu.items.find((m) => m.label === 'New Wallet').click(); await wait(600); };
  const pageOf = (name) => views.get(wallets.list.find((w) => w.name === name).id).webContents;
  const ready = async (p, test, n = 200) => { for (let i = 0; i < n; i++) { try { if (await p.executeJavaScript(test)) return true; } catch { /* still loading */ } await wait(250); } log.push('TIMED OUT ' + test); return false; };
  const totals = (p) => p.executeJavaScript(`({ total: data.coins.reduce((a, c) => a + c.value, 0), run: data.txs.at(-1)?.bal ?? 0, node: data.nodeBalance.total_shielded_sats + data.nodeBalance.total_transparent_sats, rows: data.txs.length, height: data.height })`);
  const settled = `window.ready && data && !state.syncing && !state.problem`;
  win.webContents.once('did-finish-load', async () => {
    const L = await import(helper); watch(win.webContents, 'shell');
    try {
      await wait(800);
      if (stage === '1') {
        await menuNew(); await shot(win.webContents, 'new'); await press(shell, 'Continue'); log.push('no name: ' + (await shell(`document.querySelector('.err').textContent`)));
        await put(shell, '[name=name]', 'Savings'); await press(shell, 'Continue'); const words = await shell(`[...document.querySelectorAll('ol li')].map((l) => l.lastChild.textContent)`); log.push('words: ' + words.length); await shot(win.webContents, 'words');
        await press(shell, 'I wrote them down'); await press(shell, 'Create wallet'); log.push('wrong answers: ' + (await shell(`document.querySelector('.err').textContent`)) + ' wallets: ' + wallets.list.length); await shot(win.webContents, 'check');
        await shell(`document.querySelectorAll('input').forEach((i) => { i.value = ${JSON.stringify(words)}[Number(i.parentElement.textContent.match(/\\d+/)[0]) - 1]; i.dispatchEvent(new Event('input', { bubbles: true })); })`); await press(shell, 'Create wallet');
        await wait(1500); const p = pageOf('Savings'); watch(p, 'Savings'); const run = (c) => p.executeJavaScript(c); await ready(p, 'window.ready'); await shot(p, 'starting'); await ready(p, settled); log.push('synced: ' + JSON.stringify(await totals(p)));
        log.push('phrase file removed: ' + !fs.existsSync(path.join(app.getPath('userData'), 'wallets', wallets.list[1].id, 'first-start')) + ', tabs: ' + (await shell(`[...document.querySelectorAll('#bar button')].map((b) => b.textContent).join(' | ')`)));
        const s = wallets.sessions.get(wallets.list[1].id), pub = await run(`currentAddress('Public')`), priv = await run(`currentAddress('Private')`);
        await L.z1('create_transparent_transfer', pub, 700000, 1000); await L.bmm(1); await L.z1('create_shielded_transfer', priv, 300000, 1000).catch((e) => log.push('node 1 private: ' + e.message)); await L.bmm(4); await wait(1500); await run('refresh()'); await run('refresh()'); log.push('received: ' + JSON.stringify(await totals(p)));
        const back = await L.z1('get_new_transparent_address'); await press(run, 'Send'); await put(run, 'label input', back); await put(run, 'input[aria-label="Amount"]', '0.001'); await press(run, 'Review payment'); await press(run, 'Send now'); await ready(p, '!state.sending'); log.push('sent: ' + (await run('state.reviewError || state.notice'))); await L.bmm(1); await wait(1000); await run('refresh()'); await run('refresh()');
        log.push('after sending: ' + JSON.stringify(await totals(p))); await shot(p, 'savings'); await press(run, 'Settings'); await wait(1200); await shot(p, 'settings'); await put(run, 'input[aria-label="Wallet name"]', 'BitWindow'); await press(run, 'Rename'); log.push('rename to a taken name: ' + (await run('state.nameText'))); await shot(win.webContents, 'bar');
        fs.writeFileSync(memo, JSON.stringify({ words, end: await totals(p), pid: s.runner.child.pid }));
      } else {
        const m = JSON.parse(fs.readFileSync(memo)), p = pageOf('Savings'); let old = true; try { process.kill(m.pid, 0); } catch { old = false; } log.push('old node still running: ' + old); watch(p, 'Savings'); await ready(p, settled); log.push('reopened: ' + JSON.stringify(await totals(p)));
        await menuNew(); await shell(`document.querySelector('input[value=restore]').click()`); await wait(300); await put(shell, '[name=name]', 'Copy'); await put(shell, 'textarea', m.words.slice(0, 11).join(' ')); await press(shell, 'Restore wallet'); log.push('11 words: ' + (await shell(`document.querySelector('.err').textContent`)));
        await put(shell, 'textarea', '  ' + m.words.join('\n').toUpperCase()); await shot(win.webContents, 'restore'); await press(shell, 'Restore wallet'); await wait(1500); const q = pageOf('Copy'); watch(q, 'Copy'); await ready(q, settled); await wait(3500); await q.executeJavaScript('refresh()'); log.push('restored: ' + JSON.stringify(await totals(q)) + ' same money: ' + ((await totals(q)).total === m.end.total) + ' missing: ' + (await q.executeJavaScript('data.missing.count')));
        await press((c) => q.executeJavaScript(c), 'Settings'); await q.executeJavaScript(`setTimeout(() => wallet.closeWallet(), 50); 1`); await wait(2500); log.push('tabs after closing: ' + (await shell(`[...document.querySelectorAll('#bar button')].map((b) => b.textContent).join(' | ')`)));
        await menuNew(); await shot(win.webContents, 'closed'); await press(shell, 'Open Copy'); await wait(1500); await ready(pageOf('Copy'), settled); log.push('reopened copy: ' + JSON.stringify(await totals(pageOf('Copy'))));
      }
    } catch (e) { log.push('FAILED ' + e.stack); }
    fs.writeFileSync(path.join(dir, 'log' + stage + '.txt'), log.join('\n')); app.quit();
  });
};
