// The tab bar, and the page that creates, restores and reopens wallets.
'use strict';
const bar = document.getElementById('bar'), page = document.getElementById('page');
const el = (tag, props = {}, ...kids) => { const { on, ...rest } = props, n = document.createElement(tag); for (const [k, v] of Object.entries(rest)) if (v !== false && v != null) k === 'text' ? (n.textContent = v) : n.setAttribute(k, v === true ? '' : v); for (const [k, f] of Object.entries(on || {})) n.addEventListener(k, f); n.append(...kids); return n; };
let tabs = { active: null, open: [], closed: [] }, step = 'form', form = { name: '', how: 'new', mode: '', phrase: '' }, found = false, draft = null;

function drawBar() {
  const tab = (id, text, cls) => el('button', { role: 'tab', text, title: text, class: cls, 'aria-selected': String(tabs.active === id), on: { click: () => { if (id === null && tabs.active !== null) start(); shell.select(id); } } });
  bar.replaceChildren(...tabs.open.map((t) => tab(t.id, t.name, '')), tab(null, '+ New wallet', 'new'));
}
async function start() { if (step !== 'form') return; drawPage(); found = await shell.detect(); if (step === 'form') { form.mode ||= found ? 'bitwindow' : 'public'; drawPage(); } }

const field = (label, value, change, extra = {}) => el('label', { class: 'f' }, label, el('input', { type: 'text', value, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', ...extra, on: { input: (e) => change(e.target.value) } }));
const option = (group, value, title, text, now, pick) => { const i = el('input', { type: 'radio', name: group, value, on: { change: () => pick(value) } }); i.checked = now === value; return el('label', { class: 'o' }, i, el('span', {}, el('strong', { text: title }), el('span', { text }))); };
const error = el('div', { class: 'err', role: 'alert' });
page.addEventListener('input', () => { error.textContent = ''; });
const button = (text, go, click) => el('button', { class: go ? 'b go' : 'b', text, on: { click } });

function drawPage() {
  const focused = document.activeElement?.name; error.textContent = '';
  if (step === 'words') page.replaceChildren(
    el('h1', { text: 'Write down your recovery phrase' }), el('p', { text: 'These 12 words are the only backup of “' + form.name.trim() + '”. Write them on paper, in this order.' }),
    el('ol', {}, ...draft.words.map((w, i) => el('li', {}, el('span', { text: i + 1 + '.' }), w))),
    el('div', { class: 'warn', text: 'This is the only time they are shown. Without them, the coins are lost if this Mac breaks. Anyone who sees them can take the coins, so do not photograph them or type them anywhere else.' }),
    el('div', { class: 'row' }, button('I wrote them down', true, () => { step = 'check'; drawPage(); }), button('Cancel', false, cancel)));
  else if (step === 'check') {
    const answers = ['', '', ''], boxes = draft.quiz.map((n, i) => field('Word ' + (n + 1), '', (v) => { answers[i] = v; }));
    page.replaceChildren(el('h1', { text: 'Check your recovery phrase' }), el('p', { text: 'Type these three words from your paper.' }), ...boxes, error,
      el('div', { class: 'row' }, button('Create wallet', true, async () => finish(await shell.create(answers))), button('Show the words again', false, () => { step = 'words'; drawPage(); })));
    boxes[0].querySelector('input').focus();
  } else {
    const restoring = form.how === 'restore';
    page.replaceChildren(el('h1', { text: 'New wallet' }), field('Name', form.name, (v) => { form.name = v; }, { name: 'name', placeholder: 'For example, Savings', maxlength: '40' }),
      el('fieldset', {}, option('how', 'new', 'Create a new wallet', 'Starts empty, with a new recovery phrase.', form.how, (v) => { form.how = v; drawPage(); }), option('how', 'restore', 'Restore a wallet', 'Brings back a zSide wallet from its recovery phrase.', form.how, (v) => { form.how = v; drawPage(); })),
      ...(restoring ? [(() => { const t = el('textarea', { name: 'phrase', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: 'Type the words in order, with a space between them', on: { input: (e) => { form.phrase = e.target.value; } } }); t.value = form.phrase; return el('label', { class: 'f' }, 'Recovery phrase', t); })()] : []),
      el('fieldset', {}, el('legend', { text: 'Get eCash data from' }), option('mode', 'bitwindow', 'BitWindow', found ? 'Found on this computer. Most private, but BitWindow has to be open.' : 'Not running right now. BitWindow has to be open while you use this wallet.', form.mode, (v) => { form.mode = v; }), option('mode', 'public', 'Public server', 'Works without BitWindow. The server can see your internet address, but not your keys, addresses or balance.', form.mode, (v) => { form.mode = v; })),
      el('p', { text: 'Each wallet runs its own zSide node, which uses about 2 GB of disk space. You can change the connection later in Settings.' }), error,
      el('div', { class: 'row' }, button(restoring ? 'Restore wallet' : 'Continue', true, async () => { if (restoring) return finish(await shell.restore(form)); const r = await shell.begin(form); if (r.error) { error.textContent = r.error; return; } draft = r; step = 'words'; drawPage(); scrollTo(0, 0); })),
      ...(tabs.closed.length ? [el('h2', { text: 'Closed wallets' }), el('div', { class: 'row' }, ...tabs.closed.map((w) => button('Open ' + w.name, false, () => shell.reopen(w.id))))] : []));
    if (focused) page.querySelector(`[name="${CSS.escape(focused)}"]:is(:checked, [type=text], textarea)`)?.focus();
  }
}
function reset() { step = 'form'; draft = null; form = { name: '', how: 'new', mode: '', phrase: '' }; page.replaceChildren(); }
function cancel() { shell.cancel(); reset(); start(); }
function finish(r) { if (r.error) { error.textContent = r.error; return; } reset(); }
shell.onTabs((t) => { const was = tabs; tabs = t; drawBar(); if (t.active === null && (was.active !== null || !page.children.length || was.closed.length !== t.closed.length)) start(); });
shell.tabs().then((t) => { tabs = t; drawBar(); if (t.active === null) start(); });
