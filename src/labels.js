// Labels carry over between transactions, coins and addresses the way they do in eCash Nest (and Sparrow):
// - a transaction's label goes to the wallet's coins from it, as "<label> (received)" or "<label> (change)",
//   and to their addresses, unless those already have a label of their own
// - a coin's label goes to its transaction, if that has none
// - an address's label goes to the transactions that paid it, if they have none
// - a new transaction takes the label of the address it paid, or passes on the label it was sent with
// Only empty labels, or ones made this way, are ever filled in; a label someone typed is never replaced.

const { newSpelling } = require('./spend');
const auto = (t) => / \((received|change)\)$/.test(t);

function fromTx(labels, view, row, text) {
  const known = new Set(view.addrs.map((a) => a.addr));
  for (const c of view.coins) {
    if (c.tx !== row.i) continue;
    const k = 'coin:' + c.key;
    if (!labels[k] || auto(labels[k])) labels[k] = text + (c.change ? ' (change)' : ' (received)');
  }
  for (const o of row.outs) {
    if (!o.mine || !known.has(o.addr)) continue;
    const k = 'addr:' + o.addr;
    if (!labels[k]) labels[k] = text;
  }
}

// Someone typed a label (or cleared one): store it, then carry it over
function set(labels, view, key, text) {
  text = String(text).slice(0, 500);
  if (!text.trim()) { delete labels[key]; return labels; }
  labels[key] = text;
  if (!view) return labels;
  const rows = view.txs, empty = (r) => !labels['tx:' + r.id];
  if (key.startsWith('tx:')) {
    const r = rows.find((x) => 'tx:' + x.id === key); if (r) fromTx(labels, view, r, text);
  } else if (key.startsWith('coin:')) {
    const c = view.coins.find((x) => 'coin:' + x.key === key), r = c && c.tx !== null ? rows[c.tx] : null;
    if (r && empty(r)) { labels['tx:' + r.id] = text; fromTx(labels, view, r, text); }
  } else if (key.startsWith('addr:')) {
    const addr = key.slice(5);
    for (const r of rows) if (empty(r) && r.outs.some((o) => o.mine && o.addr === addr)) { labels['tx:' + r.id] = text; fromTx(labels, view, r, text); }
  }
  return labels;
}

// After each reading of the wallet: transactions not seen before take over labels. Returns true if anything changed.
function arrive(labels, view, seen) {
  let changed = false;
  for (const r of view.txs) {
    if (r.wait || seen.has(r.id)) continue;
    seen.add(r.id);
    const before = JSON.stringify(labels);
    let text = labels['tx:' + r.id];
    if (!text) { const o = r.outs.find((x) => x.mine && labels['addr:' + x.addr]); if (o) text = labels['tx:' + r.id] = labels['addr:' + o.addr]; }
    if (text) fromTx(labels, view, r, text);
    changed ||= JSON.stringify(labels) !== before;
  }
  return changed;
}

// Labels of private addresses saved under the old spelling (t-shld1) move to the new one (shld1)
function respell(labels) {
  for (const k of Object.keys(labels)) if (k.startsWith('addr:t-shld1')) {
    const to = 'addr:' + newSpelling(k.slice(5)); if (to === k) continue;
    if (!labels[to]) labels[to] = labels[k];
    delete labels[k];
  }
  return labels;
}

module.exports = { set, arrive, respell };
