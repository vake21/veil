// The tab bar, and the page that creates, restores and reopens wallets.
'use strict';
const bar = document.getElementById('bar'), page = document.getElementById('page');
const el = (tag, props = {}, ...kids) => { const { on, ...rest } = props, n = document.createElement(tag); for (const [k, v] of Object.entries(rest)) if (v !== false && v != null) k === 'text' ? (n.textContent = v) : n.setAttribute(k, v === true ? '' : v); for (const [k, f] of Object.entries(on || {})) n.addEventListener(k, f); n.append(...kids); return n; };
const blank = () => ({ name: '', mode: '', phrase: '', password: '', again: '' });
let tabs = { active: null, page: null, open: [], folder: '', connected: false }, step = 'form', form = blank(), found = false, draft = null, drawn = '';

function drawBar() { bar.replaceChildren(...tabs.open.map((t) => el('div', { class: 'tab', 'data-on': tabs.active === t.id }, el('button', { role: 'tab', text: t.name, title: t.name, 'aria-selected': String(tabs.active === t.id), on: { click: () => shell.select(t.id) } }), el('button', { class: 'x', text: '\u00d7', title: 'Close', 'aria-label': 'Close ' + t.name, on: { click: () => shell.close(t.id) } })))); }

const field = (label, value, change, extra = {}) => el('label', { class: 'f' }, label, el('input', { type: 'text', value, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', ...extra, on: { input: (e) => change(e.target.value) } }));
const option = (group, value, title, text, now, pick) => { const i = el('input', { type: 'radio', name: group, value, on: { change: () => pick(value) } }); i.checked = now === value; return el('label', { class: 'o' }, i, el('span', {}, el('strong', { text: title }), el('span', { text }))); };
const error = el('div', { class: 'err', role: 'alert' });
page.addEventListener('input', () => { error.textContent = ''; });
const button = (text, go, click) => el('button', { class: go ? 'b go' : 'b', text, on: { click } });

// Runs something that can fail, shows why, and keeps the button from being pressed twice
const run = (text, work) => { const b = button(text, true, async () => { b.disabled = true; error.textContent = ''; try { const r = await work(); if (r?.error) error.textContent = r.error; } finally { b.disabled = false; } }); return b; };
const secret = (label, change, extra = {}) => field(label, '', change, { type: 'password', ...extra });
// A page with fields, an error line and buttons. Enter presses the main button.
function show(title, text, parts, ...buttons) { error.textContent = ''; const f = el('form', { class: 'p', on: { submit: (e) => e.preventDefault() } }, ...parts, error, el('div', { class: 'row' }, ...buttons)); for (const b of buttons) b.type = 'button'; f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.nodeName === 'INPUT') { e.preventDefault(); buttons[0].click(); } }); page.replaceChildren(el('h1', { text: title }), ...[].concat(text).map((t) => el('p', { text: t })), f); f.querySelector('input:not([type=radio])')?.focus(); scrollTo(0, 0); }

async function drawPage() {
  const t = tabs.open.find((x) => x.id === tabs.active), kind = tabs.page || (t ? t.state : 'home'), key = kind + ':' + (t?.id ?? '') + ':' + (tabs.page === 'new' ? step : ''); if (key === drawn) return; drawn = key;
  const closeTab = () => button('Close tab', false, () => shell.close(t.id)), cancel = () => button('Cancel', false, () => { form = blank(); step = 'form'; draft = null; drawn = ''; shell.cancel(); });
  const pair = (what) => [secret(what, (v) => { form.password = v; }), secret('Repeat the password', (v) => { form.again = v; })];
  if (kind !== 'new' && kind !== 'restore') form = blank();
  if (kind === 'open') page.replaceChildren();
  else if (kind === 'home') show('zSide Wallet', 'No wallet is open.', [], button('New wallet', true, () => shell.page('new')), button('Open wallet\u2026', false, () => shell.open()), button('Restore wallet', false, () => shell.page('restore')));
  else if (kind === 'locked') show('Open \u201c' + t.name + '\u201d', '', [secret('Password', (v) => { form.password = v; })], run('Open', () => shell.unlock(t.id, form.password)), closeTab());
  else if (kind === 'missing') show('\u201c' + t.name + '\u201d was not found', ['The wallet file is not where it was: ' + t.file, 'If you moved it, open it from its new place. If it is gone, restore the wallet from its recovery phrase.'], [], button('Open wallet\u2026', true, () => shell.open()), button('Restore wallet', false, () => shell.page('restore')), closeTab());
  else if (kind === 'protect') show('Choose a password for \u201c' + t.name + '\u201d', ['Wallets are now kept as files, encrypted with a password. This puts \u201c' + t.name + '\u201d in ' + tabs.folder + '.', 'You need the password each time you open the wallet. If you forget it, only your 12 words can bring the wallet back.'], pair('Password'), run('Save wallet', () => shell.protect(t.id, form.password, form.again)));
  else if (kind === 'password') { let old = ''; const id = t.id; show('Change the password of \u201c' + t.name + '\u201d', 'Copies you made of the wallet file keep the old password.', [secret('Current password', (v) => { old = v; }), ...pair('New password')], run('Change password', async () => { const r = await shell.changePassword(id, old, form.password, form.again); if (!r.error) shell.select(id); return r; }), button('Cancel', false, () => shell.select(id))); }
  else if (kind === 'new' && step === 'words') show('Write down your recovery phrase', 'These 12 words can bring \u201c' + form.name.trim() + '\u201d back if you lose its file or forget its password. Write them on paper, in this order.', [
    el('ol', {}, ...draft.words.map((w, i) => el('li', {}, el('span', { text: i + 1 + '.' }), w))),
    el('div', { class: 'warn', text: 'This is the only time they are shown. Anyone who sees them can take the coins, so do not photograph them or type them anywhere else.' })], button('I wrote them down', true, () => { step = 'check'; drawPage(); }), cancel());
  else if (kind === 'new' && step === 'check') { const answers = ['', '', '']; show('Check your recovery phrase', 'Type these three words from your paper.', draft.quiz.map((n, i) => field('Word ' + (n + 1), '', (v) => { answers[i] = v; })), run('Create wallet', async () => { const r = await shell.create(answers); if (!r.error) { step = 'form'; draft = null; form = blank(); } return r; }), button('Show the words again', false, () => { step = 'words'; drawPage(); })); }
  else {
    const restoring = kind === 'restore'; form = blank(); if (!tabs.connected) { found = await shell.detect(); form.mode = found ? 'bitwindow' : 'public'; if (drawn !== key) return; }
    const words = el('textarea', { autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Type the words in order, with a space between them', on: { input: (e) => { form.phrase = e.target.value; } } });
    show(restoring ? 'Restore a wallet' : 'New wallet', restoring ? 'Brings back a zSide wallet from its 12 words.' : [], [field('Name', '', (v) => { form.name = v; }, { name: 'name', placeholder: 'For example, Savings', maxlength: '40' }), ...(restoring ? [el('label', { class: 'f' }, 'Recovery phrase', words)] : []), ...pair('Password'),
      el('p', { text: 'The wallet is saved as a file in ' + tabs.folder + ', encrypted with this password.' }),
      ...(tabs.connected ? [] : [el('fieldset', {}, el('legend', { text: 'Get eCash data from' }), option('mode', 'bitwindow', 'BitWindow', found ? 'Found on this computer. Most private, but BitWindow has to be open.' : 'Not running right now. BitWindow has to be open while you use your wallets.', form.mode, (v) => { form.mode = v; }), option('mode', 'public', 'Public server', 'Works without BitWindow. The server can see your internet address, but not your keys, addresses or balance.', form.mode, (v) => { form.mode = v; })),
        el('p', { text: 'The first wallet downloads the blockchain, about 2 GB. All your wallets share it.' })])],
    restoring ? run('Restore wallet', () => shell.restore(form)) : run('Continue', async () => { const r = await shell.begin(form); if (r.error) return r; draft = r; step = 'words'; drawPage(); }), cancel());
  }
}
const take = (t) => { tabs = t; drawBar(); drawPage(); };
shell.onTabs(take); shell.tabs().then(take);
