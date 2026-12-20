# Veil

An easy Mac wallet for zSide, the private sidechain of eCash. It shows a wallet, sends public and private payments, makes coins private or public, and withdraws to eCash.

- `npm start` runs it, `npm test` runs the tests, `npm run pack` builds the Mac app in `dist/`.
- Every wallet is a tab with its own page. A wallet is one file, `~/Veil Wallets/<name>.zside`, encrypted with its password (Argon2id with Sparrow's settings + AES-256-GCM, `src/vault.js`). Its recovery phrase is shown once and never kept. Veil used to be called zSide Wallet; `src/migrate.js` moves the old folders over the first time Veil opens.
- All wallets share one zSide node and one copy of the blockchain (`src/engine.js`, `src/runner.js`). The node works for one wallet at a time; clicking a tab restarts it with that wallet. Only the wallet in use is unpacked, in the app's own folder, because the node can only read unencrypted keys. It is encrypted again when you switch, close or quit.
- The BitWindow tab shows the wallet inside BitWindow instead, through the zSide node on `127.0.0.1:6098`.
- eCash data comes from an enforcer: BitWindow's (`127.0.0.1:50051`), your own, or the public one at seed.ecash.eu.com.
- `src/relay.js` sits between the node and an enforcer on the internet and repeats failed requests, because the node starts its first sync over at any single failure.
- `build/thunder-orchard` is the zSide node (version 0.19.3, MIT, LayerTwo Labs). It is not in git: copy it from BitWindow, or build it from [thunder-orchard](https://github.com/iwakura-rein/thunder-orchard), before running or packaging. Only Apple Silicon Macs are supported for now.
- `src/node.js` lists every node command the app may use. `src/history.js` rebuilds the history and has no network access. `src/spend.js` prepares payments: amounts, addresses, coin choice and the exact transaction to sign. A payment is fixed on the review page and can be confirmed once.
- `ZSIDE_SHOT=folder npx electron . --user-data-dir=folder/data` clicks through every page and saves pictures. They show the real wallet, so do not share them.

Veil is not yet signed by Apple or reviewed by anyone outside the project. Use it with small amounts.
- `test/create.js` creates, uses, reopens and restores wallets through the screens. `test/pay.js` makes every kind of payment through the screens. Both only run on a private practice chain (`ZSIDE_NET=regtest`).

Includes Open Sans and Inconsolata (SIL Open Font License / Apache 2.0) and qrcode-generator by Kazuhiko Arase (MIT), plus noble-hashes and scure-base by Paul Miller (MIT).

## License

MIT
