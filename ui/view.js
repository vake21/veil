// Fills the template ({{holes}}, sc-for, sc-if) and updates only what changed on the page.
'use strict';
const View = (() => {
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const get = (p, c) => p.trim().split('.').reduce((o, k) => (o == null ? o : o[k]), c);
  let handlers = [];
  const fill = (t, c) => t
    .replace(/ (onClick|onChange|onCommit)="\{\{(.*?)\}\}"/g, (_, n, p) => { const f = get(p, c); return typeof f === 'function' ? ` data-${n.toLowerCase()}="${handlers.push(f) - 1}"` : ''; })
    .replace(/ (disabled|checked|readonly)="\{\{(.*?)\}\}"/g, (_, n, p) => (get(p, c) ? ` ${n}=""` : ''))
    .replace(/ (aria-current)="\{\{(.*?)\}\}"/g, (_, n, p) => (get(p, c) ? ` ${n}="${esc(get(p, c))}"` : ''))
    .replace(/\{\{(.*?)\}\}/g, (_, p) => { const v = get(p, c); if (v === undefined) console.error('Missing in template: ' + p); return esc(v ?? ''); });
  function expand(t, c) {
    let out = '';
    for (;;) {
      const m = /<sc-(for|if)\s([^>]*)>/.exec(t); if (!m) return out + fill(t, c);
      out += fill(t.slice(0, m.index), c);
      const start = m.index + m[0].length, re = new RegExp('<(/?)sc-' + m[1] + '[\\s>]', 'g'); re.lastIndex = start;
      let depth = 1, k; while (depth) { k = re.exec(t); depth += k[1] ? -1 : 1; }
      const inner = t.slice(start, k.index), at = (n) => (new RegExp(n + '="([^"]*)"').exec(m[2]) || [])[1];
      if (m[1] === 'if') { if (get(at('value').replace(/[{}]/g, ''), c)) out += expand(inner, c); } else for (const x of get(at('list').replace(/[{}]/g, ''), c)) out += expand(inner, { ...c, [at('as')]: x });
      t = t.slice(t.indexOf('>', k.index) + 1);
    }
  }
  function patch(a, b) {
    for (const { name } of [...a.attributes]) if (!b.hasAttribute(name)) a.removeAttribute(name);
    for (const { name, value } of [...b.attributes]) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
    const A = [...a.childNodes], B = [...b.childNodes];
    B.forEach((n, i) => { const o = A[i]; if (!o) a.append(n); else if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) o.replaceWith(n); else if (n.nodeType === 3) { if (o.data !== n.data) o.data = n.data; } else if (n.nodeType === 1) patch(o, n); });
    A.slice(B.length).forEach((n) => n.remove());
    if (a.nodeName === 'INPUT') { const v = b.getAttribute('value') ?? ''; if (a.type !== 'checkbox' && a.value !== v) a.value = v; a.checked = b.hasAttribute('checked'); }
    if (a.nodeName === 'SELECT') { const v = b.getAttribute('value'); if (a.value !== v) a.value = v; }
  }
  function render(root, template, values) {
    handlers = []; const t = document.createElement('template'); t.innerHTML = expand(template, values);
    const next = document.createElement('div'); next.id = root.id; next.append(t.content); patch(root, next);
  }
  function listen(root) {
    const run = (kind) => (e) => { let stop = false; for (let n = e.target; n && n !== root && !stop; n = n.parentElement) { if (n.disabled) return; const i = n.dataset?.[kind]; if (i !== undefined) handlers[i]({ target: e.target, stopPropagation: () => { stop = true; } }); } };
    root.addEventListener('click', run('onclick')); root.addEventListener('input', run('onchange')); root.addEventListener('change', run('oncommit')); // oncommit: Enter, or leaving the box
  }
  return { render, listen };
})();
