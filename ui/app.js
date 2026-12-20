'use strict';
const P = '#7fdccb', Q = '#d0d0d0', G = '#e8a84a', E8 = 1e8;
const fmt = (n) => (n < 0 ? '-' : '') + (Math.abs(n) / E8).toFixed(8);
const when = (t) => { if (!t) return 'Unknown'; const d = new Date(t * 1000), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); };
const short = (a) => (a.length > 24 ? a.slice(0, 11) + '…' + a.slice(-7) : a.length > 18 ? a.slice(0, 8) + '…' + a.slice(-6) : a);
const ICON = { txs: 'M3 8h17M16 4l4 4-4 4M21 16H4M8 12l-4 4 4 4', send: 'M21 3L3 10l7 4 4 7zM21 3L10 14', receive: 'M12 4v15M5 12l7 7 7-7', privacy: 'M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3', move: 'M14 4h6v16h-6M3 12h11M10 8l4 4-4 4', addrs: 'M9 6h12M9 12h12M9 18h12M3 6h2M3 12h2M3 18h2', settings: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5M8 14.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5', utxos: 'M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0' };
const root = document.getElementById('app');
let template = '', labels = {}, data = null;
const state = { view: 'txs', tx: 0, recv: 'priv', fresh: {}, copied: '', dep: '', depFor: '', sort: { txs: ['date', -1], utxos: ['value', -1] }, problem: 'Connecting to your zSide node…', conn: 'bitwindow', ownZ: '', ownE: '', saved: {}, status: null, connError: '', looking: false, lookText: '', labelText: '' };
const set = (x) => { Object.assign(state, x); draw(); };

// Axis with at most four round steps
const scale = (max) => { const raw = (max || 1) / 4, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((m) => m * p).find((x) => x >= raw), top = Math.ceil((max || 1) / step - 1e-9) * step, y = (v) => 148 - (v / top) * 136, vs = []; for (let v = 0; v <= top + step / 1e6; v += step) vs.push(v); const dp = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)); return { y, ticks: vs.map((v) => ({ y: y(v) + 4, t: v.toFixed(dp) })), grid: vs.slice(1).map((v) => `M44 ${y(v)}H590`).join('') }; };
const balanceChart = (txs) => {
  const s = scale(Math.max(0, ...txs.map((t) => t.bal)) / E8), pts = txs.filter((t) => t.time), day = (t) => new Date(t * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  if (!pts.length) return { ...s, line: '', from: '', to: '' };
  const a = pts[0].time, z = Math.max(Date.now() / 1000, pts.at(-1).time), x = (t) => (50 + ((t - a) / (z - a || 1)) * 540).toFixed(1);
  return { ...s, from: day(a), to: day(z), line: pts.map((t, i) => (i ? `H${x(t.time)}V` : `M${x(t.time)} `) + s.y(t.bal / E8).toFixed(1)).join('') + 'H590' };
};
const coinChart = (coins) => { const top = [...coins].sort((a, b) => b.value - a.value).slice(0, 40), s = scale(Math.max(0, ...top.map((c) => c.value)) / E8), w = 540 / Math.max(top.length, 3); return { ...s, bars: top.map((c, i) => ({ x: 52 + i * w, cx: 52 + i * w + w * 0.43, w: w * 0.86, y: s.y(c.value / E8), h: 148 - s.y(c.value / E8), kind: top.length > 9 ? '' : c.type, fill: c.type === 'Private' ? '#3f9c8c' : '#8c8c8c' })) }; };
const flow = (t) => {
  const side = (x) => ({ kind: x.kind, addr: x.addr, amount: x.sats == null ? 'Unknown' : fmt(x.sats), color: x.type === 'Private' ? P : x.type === 'eCash' ? G : Q });
  const ins = t.ins.map(side), outs = [...t.outs.map(side), ...(t.fee ? [{ kind: 'Fee', addr: t.feeNote, amount: fmt(t.fee), color: G }] : [])];
  const h = Math.max(ins.length, outs.length, 1) * 88 - 12, m = h / 2, ys = (n) => Array.from({ length: n }, (_, i) => m + (i - (n - 1) / 2) * 88);
  return { ins, flow: outs, h, dIn: ys(ins.length).map((y) => `M4 ${y}C40 ${y} 30 ${m} 66 ${m}`).join(''), dOut: ys(outs.length).map((y) => `M4 ${m}C40 ${m} 30 ${y} 66 ${y}`).join('') };
};
const qrOf = (text) => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createDataURL(6, 0); };

function values() {
  const s = state, d = data || { txs: [], coins: [], addrs: [], missing: { count: 0 } }, go = (view) => () => { set({ view, copied: '' }); if (view === 'move') loadDeposit(); if (view === 'settings') loadStatus(); };
  const lab = (k) => labels[k] ?? '', setLab = (k) => (e) => { labels[k] = e.target.value; wallet.setLabel(k, e.target.value); draw(); };
  const txName = (t) => lab('tx:' + t.id) || t.title, sum = (xs) => xs.reduce((a, c) => a + c.value, 0), of = (type) => d.coins.filter((c) => c.type === type);
  const sorted = (view, rows) => { const [k, dir] = s.sort[view], v = (r) => (typeof r[k] === 'string' ? r[k].toLowerCase() : r[k]); return rows.sort((a, b) => (v(a) < v(b) ? -dir : v(a) > v(b) ? dir : (a.i - b.i) * dir)); };
  const heads = (view, keys) => Object.fromEntries(keys.map((k) => { const [c, dir] = s.sort[view], on = c === k; return [k, { aria: on ? (dir > 0 ? 'ascending' : 'descending') : 'none', arrow: on ? (dir > 0 ? '\u00a0▲' : '\u00a0▼') : '', sort: () => set({ sort: { ...s.sort, [view]: [k, on ? -dir : 1] } }) }]; }));
  const copy = (id, text) => () => { if (!text) return; wallet.copy(text); set({ copied: id }); setTimeout(() => { if (state.copied === id) set({ copied: '' }); }, 1600); };
  const priv = s.recv === 'priv', recv = currentAddress(priv ? 'Private' : 'Public'), on = '#3a3a3a', off = 'transparent';
  const t = d.txs[s.tx], st = s.status, light = (x) => (!x ? ['#c4c4c4', 'Checking…'] : x.ok ? [P, 'Running, at block ' + x.height.toLocaleString('en-US')] : ['#ff9a92', x.why === 'not running' ? 'Not running. Open BitWindow and start zSide.' : 'Problem: ' + x.why]);
  const [zColor, zText] = light(st?.zside), [eColor, eText] = light(st?.enforcer);
  return {
    nav: [['txs', 'Transactions'], ['send', 'Send'], ['receive', 'Receive'], ['privacy', 'Privacy'], ['move', 'Deposit / Withdraw'], ['addrs', 'Addresses'], ['utxos', 'UTXOs'], ['settings', 'Settings']].map(([id, label]) => { const c = s.view === id || (id === 'txs' && s.view === 'tx'); return { label, icon: ICON[id], go: go(id), current: c ? 'page' : '', bg: c ? G : '#2f2f2f', fg: c ? '#111' : '#f2f2f2' }; }),
    isTxs: s.view === 'txs', isUtxos: s.view === 'utxos', isTx: s.view === 'tx' && !!t, isSend: s.view === 'send', isReceive: s.view === 'receive', isPrivacy: s.view === 'privacy', isMove: s.view === 'move', isAddrs: s.view === 'addrs', isSettings: s.view === 'settings',
    problem: s.problem, missingText: d.missing.count ? `BitWindow's zSide wallet is not showing ${d.missing.count} of your public coins, worth ${fmt(d.missing.value)} ECX. They are yours and are included here. The zSide node usually adds them when the next zSide block arrives, and they can be spent after that.` : '',
    bal: fmt(sum(d.coins)), privBal: fmt(sum(of('Private'))), pubBal: fmt(sum(of('Public'))), memBal: (() => { const w = sum(d.coins.filter((c) => c.wait)); return w ? fmt(w) : '0'; })(), txCount: d.txs.length, utxoCount: d.coins.length,
    bc: balanceChart(d.txs), uc: coinChart(d.coins), ts: heads('txs', ['date', 'type', 'label', 'value', 'bal']), us: heads('utxos', ['date', 'type', 'output', 'addr', 'label', 'value']),
    txs: sorted('txs', d.txs.map((x) => ({ ...x, date: x.wait ? Infinity : x.time || 0, dateText: x.wait ? 'Unconfirmed' : when(x.time), label: lab('tx:' + x.id), setLabel: setLab('tx:' + x.id), open: () => set({ view: 'tx', tx: x.i }), valueText: fmt(x.value), balText: fmt(x.bal), typeColor: x.type.endsWith('Public') ? Q : P, color: x.value < 0 ? '#f0919a' : '#f2f2f2' }))),
    coins: sorted('utxos', d.coins.map((c, i) => ({ ...c, i, date: c.wait ? Infinity : c.time || 0, dateText: c.wait ? 'Unconfirmed' : when(c.time), output: c.output ? (c.output.endsWith(':private') ? c.output.slice(0, 8) + '..:private' : c.output.slice(0, 8) + '..:' + c.output.split(':').pop()) : 'Unknown', addr: short(c.addr), label: lab('coin:' + c.key) || (c.tx !== null && lab('tx:' + d.txs[c.tx].id) ? lab('tx:' + d.txs[c.tx].id) + (c.change ? ' (change)' : '') : ''), setLabel: setLab('coin:' + c.key), valueText: fmt(c.value), typeColor: c.type === 'Private' ? P : Q }))),
    tx: t ? { label: txName(t), title: t.title, date: t.wait ? 'Not in a block yet' : when(t.time), status: t.wait ? 'Unconfirmed' : 'Confirmed', amount: fmt(t.amount) + ' ECX', fee: t.fee === null ? (t.chain === 'eCash' ? 'None on zSide' : t.title === 'Block reward' ? 'None' : 'Unknown') : fmt(t.fee) + ' ECX', feeNote: t.fee === null ? '' : t.feeNote, block: t.block != null ? t.block.toLocaleString('en-US') : t.wait ? 'Waiting' : 'Unknown', chain: t.chain || 'zSide', note: t.note, id: t.id, ...flow(t) } : {},
    goTxs: go('txs'), stop: (e) => e.stopPropagation(),
    recvPriv: () => set({ recv: 'priv', copied: '' }), recvPub: () => set({ recv: 'pub', copied: '' }), rp: priv, rq: !priv, rpBg: priv ? on : off, rqBg: priv ? off : on, recvAddr: recv || 'No address yet. Click New address.', qr: recv ? qrOf(recv) : 'data:,', copyRecv: copy('recv', recv), copyText: s.copied === 'recv' ? 'Copied' : 'Copy', newAddr: () => newAddress(priv),
    recvNote: priv ? 'Payments to this address hide the sender, the amount and you.' : 'Anyone can see payments to this address. Use it only if the sender needs a public one.',
    depAddr: s.dep || '…', copyDep: copy('dep', s.dep), copyDepText: s.copied === 'dep' ? 'Copied' : 'Copy deposit address',
    addrGroups: [['Public', false], ['Private', false], ['Public', true], ['Private', true]].map(([type, change]) => ({ title: type + (change ? ' change addresses' : ' receive addresses'), color: type === 'Private' ? P : '#f2f2f2', rows: d.addrs.filter((a) => a.type === type && a.change === change).map((a) => ({ ...a, full: a.addr, addr: s.copied === a.addr ? 'Copied' : short(a.addr), copy: copy(a.addr, a.addr), label: lab('addr:' + a.addr) || (a.tx !== null ? lab('tx:' + d.txs[a.tx].id) : ''), setLabel: setLab('addr:' + a.addr), valueText: fmt(sum(d.coins.filter((c) => c.addr === a.addr))), fg: a.count ? '#f2f2f2' : '#b5b5b5' })) })),
    conns: [['bitwindow', 'BitWindow'], ['own', 'My own node'], ['public', 'Public server']].map(([id, label]) => ({ label, on: s.conn === id, bg: s.conn === id ? on : off, go: () => { set({ conn: id, connError: '' }); if (id === 'bitwindow' && s.saved.mode !== 'bitwindow') saveConnection(); } })),
    cBit: s.conn === 'bitwindow', cOwn: s.conn === 'own', cPub: s.conn === 'public', cLive: s.conn !== 'public', ownZ: s.ownZ, setOwnZ: (e) => set({ ownZ: e.target.value }), ownE: s.ownE, setOwnE: (e) => set({ ownE: e.target.value }), cSave: s.conn === 'own', saveConn: saveConnection, testConn: loadStatus, connError: s.connError, zColor, zText, eColor, eText,
    look: lookForCoins, looking: s.looking, lookText: s.lookText,
    expLabels: async () => set({ labelText: await wallet.exportLabels() }), impLabels: async () => { const labelText = await wallet.importLabels(); labels = await wallet.labels(); set({ labelText }); }, labelText: s.labelText,
  };
}
const draw = () => View.render(root, template, values());

function currentAddress(type) { return state.fresh[type] || data?.addrs.find((a) => a.type === type && !a.count)?.addr || ''; }
async function newAddress(priv) { try { const a = await wallet.newAddress(priv); set({ fresh: { ...state.fresh, [priv ? 'Private' : 'Public']: a }, copied: '' }); } catch { set({ problem: 'Could not make a new address. Is zSide running in BitWindow?' }); } }
async function loadDeposit() { const a = currentAddress('Public'); if (!a || a === state.depFor) return; try { set({ dep: await wallet.depositAddress(a), depFor: a }); } catch { set({ dep: '' }); } }
async function loadStatus() { set({ status: null, connError: '' }); const st = state.conn === 'own' ? await wallet.testConnection({ zside: state.ownZ, enforcer: state.ownE }) : await wallet.status(); set(st.error ? { connError: st.error } : { status: st }); }
async function saveConnection() { const r = await wallet.setConnection({ mode: state.conn, zside: state.ownZ, enforcer: state.ownE }); if (r.error) return set({ connError: r.error }); state.saved = await wallet.connection(); loadStatus(); refresh(); }
async function lookForCoins() { set({ looking: true, lookText: 'Looking…' }); try { const r = await wallet.lookForCoins(); set({ looking: false, lookText: (r.found ? `Found ${r.found} more coin${r.found > 1 ? 's' : ''}.` : 'No more coins found.') + ` Checked ${r.added} new addresses.` }); } catch { set({ looking: false, lookText: 'Could not finish. Is zSide running in BitWindow?' }); } refresh(); }
async function refresh() {
  const r = await wallet.snapshot();
  if (r.error) set({ problem: r.error === 'not running' ? (data ? 'Lost the connection to your zSide node. Showing what was last known.' : 'Your zSide node is not running. Open BitWindow and start zSide, and this wallet will connect by itself.') : 'Could not read the wallet: ' + r.error });
  else { data = r; for (const k of Object.keys(state.fresh)) if (r.addrs.some((a) => a.addr === state.fresh[k] && a.count)) delete state.fresh[k]; set({ problem: '' }); }
}
(async () => {
  [template, labels, state.saved] = await Promise.all([wallet.template(), wallet.labels(), wallet.connection()]);
  Object.assign(state, { conn: state.saved.mode, ownZ: state.saved.zside, ownE: state.saved.enforcer });
  View.listen(root); draw(); await refresh(); window.ready = true; setInterval(refresh, 10000);
})();
