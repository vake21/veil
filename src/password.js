// How strong a password is. zxcvbn (by Dropbox) estimates how many guesses it takes, looking for common passwords,
// names, words, dates, keyboard patterns and repeats. 4, its highest score, means more than ten billion guesses: the level
// it advises against someone who has the file and can guess as long as they like, as with a stolen wallet file.
'use strict';
const zxcvbn = require('zxcvbn');
const NEEDED = 4, LABELS = ['Very weak', 'Weak', 'Fair', 'Almost strong', 'Strong'], ADVICE = 'Use at least four unrelated words, or 12 or more random characters.';
function strength(password, name = '') {
  const p = String(password ?? '').normalize('NFKC'); if (!p) return { score: 0, label: '', tip: ADVICE, ok: false };
  const r = zxcvbn(p.slice(0, 100), [...String(name ?? '').split(/\s+/).filter(Boolean), String(name ?? ''), 'veil', 'zside', 'ecash', 'ecx', 'wallet', 'bitwindow', 'drivechain']), ok = r.score >= NEEDED && p.length >= 8;
  return { score: ok ? 4 : Math.min(3, r.score), label: LABELS[ok ? 4 : Math.min(3, r.score)], tip: ok ? '' : [r.feedback.warning && r.feedback.warning.replace(/\.?$/, '.'), ADVICE].filter(Boolean).join(' '), ok };
}
function problem(password, again, name) { const s = strength(password, name); return !password ? 'Choose a password.' : !s.ok ? 'That password is not strong enough. ' + s.tip : password !== again ? 'The two passwords are not the same.' : ''; }
module.exports = { strength, problem };
