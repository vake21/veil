# zSide Wallet

An easy Mac wallet for zSide, the private sidechain of eCash. It shows a wallet, sends public and private payments, makes coins private or public, and withdraws to eCash.

- `npm start` runs it, `npm test` runs the tests, `npm run pack` builds the Mac app in `dist/`.
- It connects to the zSide node on `127.0.0.1:6098` and an enforcer on `127.0.0.1:50051`, both started by BitWindow.
- `src/node.js` lists every node command the app may use. `src/history.js` rebuilds the history and has no network access. `src/spend.js` prepares payments: amounts, addresses, coin choice and the exact transaction to sign. A payment is fixed on the review page and can be confirmed once.
- `ZSIDE_SHOT=folder npx electron . --user-data-dir=folder/data` clicks through every page and saves pictures. They show the real wallet, so do not share them.
- `test/pay.js` makes every kind of payment through the screens. It only runs on a private practice chain (`ZSIDE_NET=regtest`).

Includes Open Sans and Inconsolata (SIL Open Font License / Apache 2.0) and qrcode-generator by Kazuhiko Arase (MIT), plus noble-hashes and scure-base by Paul Miller (MIT).
