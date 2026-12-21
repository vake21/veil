// Talks to the zSide node and the eCash enforcer. Only the methods listed here can be called.
'use strict';
const ALLOWED = new Set([
  'balance', 'getblockcount', 'get_best_sidechain_block_hash', 'get_block', 'get_bmm_inclusions', 'get_transaction',
  'get_utxos', 'get_stxos', 'get_wallet_utxos', 'get_wallet_utxos_unconfirmed', 'get_wallet_stxos_unconfirmed',
  'get_wallet_orchard_notes', 'get_transparent_wallet_addresses', 'get_shielded_wallet_addresses', 'format_deposit_address',
  'get_block_template', // lists the payments waiting for the next block. Mines and sends nothing.
  // These add an address to the wallet. They cannot spend.
  'get_new_transparent_address', 'get_new_shielded_address',
]);
// These only change which zSide nodes this node talks to. They cannot spend.
const PEER = new Set(['list_peers', 'connect_peer', 'forget_peer']);
// These move coins. Only Wallet.confirm uses them, after the payment was reviewed.
const SPEND = new Set(['create_shielded_transfer', 'create_shield', 'create_unshield', 'sign_transaction', 'submit_transaction']);

async function post(url, body, ms = 20000) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function connect({ zside = 'http://127.0.0.1:6098', enforcer = 'http://127.0.0.1:50051' } = {}) {
  const call = (list, ms) => async (method, ...params) => {
    if (!list.has(method)) throw new Error('Method not allowed: ' + method);
    const r = await post(zside, { jsonrpc: '2.0', id: 1, method, params }, ms);
    if (r.error) throw Object.assign(new Error(r.error.message), { refused: true }); // the node answered: nothing was sent
    return r.result;
  };
  return {
    rpc: call(ALLOWED, 20000), spend: call(SPEND, 180000), peer: call(PEER, 15000),
    enforcer: (method, body) => post(enforcer.replace(/\/+$/, '') + '/cusf.mainchain.v1.ValidatorService/' + method, body),
  };
}

module.exports = { connect, ALLOWED, SPEND };
