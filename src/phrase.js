// Recovery phrases: 12 common words that can bring a wallet back.
'use strict';
const { randomInt } = require('node:crypto'), { generateMnemonic, mnemonicToSeedSync, validateMnemonic } = require('@scure/bip39'), { wordlist } = require('@scure/bip39/wordlists/english');
const clean = (t) => String(t ?? '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
const create = () => generateMnemonic(wordlist, 128);
function problem(text) {
  const words = clean(text).split(' ').filter(Boolean); if (![12, 15, 18, 21, 24].includes(words.length)) return `A recovery phrase has 12 words. This has ${words.length}.`;
  const wrong = words.filter((w) => !wordlist.includes(w)); if (wrong.length) return `Not a recovery word: ${wrong.slice(0, 3).join(', ')}. Check the spelling.`;
  return validateMnemonic(words.join(' '), wordlist) ? '' : 'These words do not fit together. Check the order and each word.';
}
const quiz = () => { const s = new Set(); while (s.size < 3) s.add(randomInt(12)); return [...s].sort((a, b) => a - b); };
// The number a wallet's keys are made from. The zSide node keeps this, not the words.
const seed = (words) => Buffer.from(mnemonicToSeedSync(clean(words)));
module.exports = { seed, create, clean, problem, quiz };
