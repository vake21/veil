# zSide Wallet

An easy Mac wallet for zSide, the private sidechain of eCash. Version 0.1 only shows a wallet: it cannot move coins.

- `npm start` runs it, `npm test` runs the tests, `npm run pack` builds the Mac app in `dist/`.
- It connects to the zSide node on `127.0.0.1:6098` and an enforcer on `127.0.0.1:50051`, both started by BitWindow.
- `src/node.js` lists every node command the app may use. `src/history.js` rebuilds the history and has no network access.
- `ZSIDE_SHOT=folder npx electron . --user-data-dir=folder/data` clicks through every page and saves pictures. They show the real wallet, so do not share them.

Includes Open Sans and Inconsolata (SIL Open Font License / Apache 2.0) and qrcode-generator by Kazuhiko Arase (MIT).
