// Turns a password into a key with Argon2id. Runs on its own thread, so the app does not freeze and the memory is given back.
'use strict';
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
if (isMainThread) {
  module.exports = (password, { salt, passes, memory, lanes }) => new Promise((ok, no) => {
    const w = new Worker(__filename, { workerData: { password, salt, passes, memory, lanes } }); w.once('message', (k) => ok(Buffer.from(k))); w.once('error', no); w.once('exit', () => no(new Error('The password check stopped.')));
  });
} else {
  const { argon2id } = require('hash-wasm'), { password, salt, passes, memory, lanes } = workerData;
  argon2id({ password, salt: Buffer.from(salt, 'hex'), iterations: passes, memorySize: memory, parallelism: lanes, hashLength: 32, outputType: 'binary' }).then((k) => parentPort.postMessage(k));
}
