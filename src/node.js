// Talks to the zSide node and the eCash enforcer. Only the methods listed here can be called,
// so this version of the wallet cannot move coins.
'use strict';
const ALLOWED = new Set([
  'balance', 'getblockcount', 'get_best_sidechain_block_hash', 'get_block', 'get_bmm_inclusions', 'get_transaction',
  'get_utxos', 'get_stxos', 'get_wallet_utxos', 'get_wallet_utxos_unconfirmed', 'get_wallet_stxos_unconfirmed',
  'get_wallet_orchard_notes', 'get_transparent_wallet_addresses', 'get_shielded_wallet_addresses', 'format_deposit_address',
  // These add an address to the wallet. They cannot spend.
  'get_new_transparent_address', 'get_new_shielded_address',
]);

async function post(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

function connect({ zside = 'http://127.0.0.1:6098', enforcer = 'http://127.0.0.1:50051' } = {}) {
  return {
    async rpc(method, ...params) {
      if (!ALLOWED.has(method)) throw new Error('Method not allowed in this version: ' + method);
      const r = await post(zside, { jsonrpc: '2.0', id: 1, method, params });
      if (r.error) throw new Error(r.error.message);
      return r.result;
    },
    enforcer: (method, body) => post(enforcer.replace(/\/+$/, '') + '/cusf.mainchain.v1.ValidatorService/' + method, body),
  };
}

module.exports = { connect, ALLOWED };
