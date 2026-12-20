// Test only, on a private practice chain (ZSIDE_NET=regtest): makes every kind of payment by clicking through the app.
'use strict';
// The screen can refuse a picture for a moment, which says nothing about the app
const picture = async (c) => { for (let i = 0; i < 4; i++) try { return (await c.capturePage()).toPNG(); } catch { await new Promise((r) => setTimeout(r, 400)); } return Buffer.alloc(0); };
const fs = require('node:fs'), path = require('node:path');
module.exports = ({ win: host, app, views }) => {
  if (process.env.ZSIDE_NET !== 'regtest') throw new Error('Practice chain only');
  const dir = process.env.ZSIDE_SHOT, to = JSON.parse(process.env.ZSIDE_TO), log = [], wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let page; const js = (c) => page.executeJavaScript(c), win = { setContentSize: (w, h) => host.setContentSize(w, h + 52) };
  const begin = async (go) => { while (!views.size) await wait(100); page = [...views.values()][0].webContents; page.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning') log.push('CONSOLE ' + e.message); }); while (page.isLoading()) await wait(100); go(); };
  const shot = async (n) => { await wait(300); const h = await js('document.documentElement.scrollHeight'); win.setContentSize(1280, Math.min(2400, Math.max(900, h))); await wait(250); fs.writeFileSync(path.join(dir, n + '.png'), await picture(page)); win.setContentSize(1280, 900); };
  const click = async (text) => { const r = await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) return 'NO BUTTON ' + ${JSON.stringify(text)}; if (b.disabled) return 'DISABLED ' + ${JSON.stringify(text)}; b.click(); return ''; })()`); if (r) log.push(r); await wait(350); };
  const type = async (sel, v) => { await js(`(() => { const i = ${sel}; if (!i) throw new Error('no input'); i.focus(); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`); await wait(250); };
  const field = (label) => `[...document.querySelectorAll('label')].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)}))?.querySelector('input')`, amount = `document.querySelector('input[aria-label="Amount"]') || ${field('Amount')}`;
  const done = async (n) => { for (let i = 0; i < 100 && (await js('state.sending')); i++) await wait(100); await wait(500); log.push(n + ': ' + (await js(`state.reviewError || state.notice || 'nothing happened'`)) + ' | top row: ' + (await js(`state.view === 'txs' ? [...document.querySelectorAll('tbody tr')][0].innerText.replace(/\\s+/g, ' ') + ' [' + document.querySelector('tbody input').value + ']' : 'view ' + state.view`))); };
  const err = () => js(`[...document.querySelectorAll('[aria-live=polite]')].map((x) => x.textContent.trim()).filter(Boolean).pop() || ''`);
  begin(async () => {
    try {
      for (let i = 0; i < 100 && !(await js('window.ready === true')); i++) await wait(200);
      await click('Send'); log.push('empty form error: "' + (await js('values().sendError')) + '"'); await shot('send-empty');
      await type(field('Pay to'), to.main); await type(amount, '0.001'); log.push('eCash address: ' + (await js('values().sendError')));
      await type(field('Pay to'), to.pub); await type(field('Label'), 'Coffee'); await shot('send-public'); await click('Review payment'); await shot('review-public'); log.push('one click only'); await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Send now'); b.click(); b.click(); })()`); await done('public send'); await shot('after-send');
      await click('UTXOs'); await js(`[...document.querySelectorAll('tbody tr')].filter((r) => r.style.cursor === 'pointer')[0].click()`); await wait(200); await shot('utxos-picked'); await click('Withdraw Selected'); await type(field('Your eCash address'), to.main); await type(amount, '0.0002'); await shot('withdraw'); await click('Review withdrawal'); await shot('review-withdraw'); await click('Withdraw now'); await done('withdraw');
      await click('Send'); await type(field('Pay to'), to.priv); await type(amount, '0.0005'); await type(`document.querySelector('input[aria-label="Fee amount"]')`, '1,500'); await shot('send-private-fee'); await click('Use 1,000 sats'); await click('Review payment'); await shot('review-private'); await click('Send now'); await done('private send');
      await click('Privacy'); await shot('privacy'); await click('Make public'); await shot('privacy-public'); await click('Make private'); await type(amount, '0.0001'); await shot('privacy-amount'); log.push('while a payment waits: ' + (await js('values().pError')));
      fs.writeFileSync(path.join(dir, 'mine'), ''); for (let i = 0; i < 100 && fs.existsSync(path.join(dir, 'mine')); i++) await wait(200); await js('refresh()');
      await click('Review: make private'); await shot('review-shield'); await click('Go back'); log.push('go back keeps amount: ' + (await js('state.pamt'))); await click('Review: make private'); await click('Make private now'); await done('make private');
      log.push('sideways scroll: ' + (await js('document.documentElement.scrollWidth > innerWidth')));
      await js('refresh()'); log.push('balances add up: ' + (await js('data.txs.at(-1).bal === data.coins.reduce((a, c) => a + c.value, 0)')));
    } catch (e) { log.push('FAILED ' + e.stack); }
    fs.writeFileSync(path.join(dir, 'log.txt'), log.join('\n')); app.exit();
  });
};
