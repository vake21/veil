<img src="ui/logo.svg" alt="The Veil logo: a V-shaped shield of green cloth over gold" width="120">

# Veil

**A simple, friendly Mac wallet for zSide, the private sidechain of eCash (ECX).**

Website: **[veilecx.com](https://veilecx.com)**

zSide lets you keep coins either public, like ordinary eCash, or private, where amounts and addresses are hidden. Veil is built for simplicity and a good user experience. It puts everyday tasks in clear tabs, uses plain language and makes no assumption that you know how sidechains work. Your coins, your labels and your history are always one click away.

Everywhere in Veil, green means private and amber means public, so you can see at a glance which is which.

Veil follows the layout of the eCash Nest wallet (based on Sparrow), adapted for zSide's public and private coins. It is only a wallet: no block explorer, no console and no mining tools.

## What you can do

- **Send and receive.** Pay a public or private zSide address in one step, with a label and a review page before anything is sent. Public payments let you choose the fee; anything with private coins always pays zSide's standard 1,000 sat fee, so it never stands out. To get paid, Veil shows a fresh address with a QR code, and a button to copy it.
- **Make coins private or public.** Move public coins into private ones, or turn private coins back into public ones, in a couple of clicks. Veil shows which coins will be used and what stays public.
- **Move coins between eCash and zSide.** Get a deposit address to bring ECX from eCash onto zSide, and withdraw back to any eCash address. Veil shows how many eCash blocks remain before a deposit can be spent.
- **See everything clearly.** A Transactions tab with your private transactions on one side and your public ones, deposits and withdrawals on the other; click any transaction to see its inputs, outputs, amount, fee and your balance afterwards. A Coins tab lists every coin, private ones on one side and public ones on the other, with its date, label and whether it can be spent yet. An Addresses tab lists the addresses you have used, then the next ones you can use.
- **Choose your coins.** For public payments and withdrawals, you can pick exactly which coins to spend, as in eCash Nest. To withdraw everything, press Max. Private coins are always chosen for you, which keeps them private.
- **Label everything.** Label transactions, coins and addresses. Labels carry over as they do in eCash Nest: a payment labelled "Rent" leaves change labelled "Rent (change)". You can export your labels to a file and import them again.
- **Stay protected from common mistakes.** Veil checks every address and amount before you send, and lets each payment be confirmed only once.
- **Keep several wallets.** Each wallet opens in its own tab. Create, open, restore and close wallets from the File menu.
- **Know about new versions.** Veil shows an "Update available" button when a new version is released, and a red bar when an update is important. It never downloads or installs anything by itself.

## Your wallet is yours

- **Protected with a password.** Every wallet is a single file in `~/Veil Wallets`, encrypted with your password. Veil uses the same strong password protection as Sparrow and eCash Nest (Argon2id and AES-256-GCM). Without the password, the file cannot be read. Every wallet needs a password, and it has to be a strong one: Veil estimates how many guesses it would take with [zxcvbn](https://github.com/dropbox/zxcvbn) and only accepts its highest score.
- **Easy to back up, two ways.**
  - **12-word recovery phrase:** written down when you create the wallet, it brings back all your coins on any computer, even if the file is lost. Veil checks that you wrote it down correctly. It is also kept inside the encrypted wallet file, so that Settings can show it again after asking for your password.
  - **The wallet file:** copy it to a USB stick or another computer to keep your labels and history too. It stays encrypted wherever you put it.
- **No account, no sign-up.** Veil talks only to the zSide network and the eCash source you choose. Once a day it also asks GitHub whether there is a new version, which you can switch off in Settings. GitHub can see your internet address, but nothing about your wallets.

## Connect the way you like

zSide needs information from the eCash blockchain. Veil gives you three choices, which you can change anytime in Settings:

- **BitWindow:** if BitWindow runs on the same Mac, Veil notices it when you set up your first wallet and offers to use its eCash node.
- **Your own node:** point Veil at your own eCash node and enforcer.
- **A public server:** no node of your own needed. Veil connects to a public eCash server and works right away.

Veil includes its own zSide node and keeps it in sync for you. All your wallets share it and one copy of the zSide blockchain, so opening another wallet takes seconds, not gigabytes. You can also open the wallet inside BitWindow in a Veil tab.

## Download

Get Veil from the [releases page](https://github.com/vake21/veil/releases/latest). It runs on Macs with Apple silicon (M1 and newer) and macOS 13 or later.

1. Download `Veil-<version>-macos-arm64.zip`, open it, and move **Veil** to your Applications folder.
2. Open Veil. It is not signed by Apple yet, so macOS blocks it the first time. Click **Done**, not Move to Trash.
3. Open **System Settings > Privacy & Security**, scroll down, and click **Open Anyway** next to Veil. You only do this once for each version.

To update, quit Veil and replace the app with the new one. Your wallets and labels are kept outside the app.

### Check the download

Because Apple does not vouch for Veil, please check that your download is the real one. Every release is signed with the release key in [`release-key.asc`](release-key.asc). With [GPG](https://gpgtools.org) installed, download the zip, `SHA256SUMS`, `SHA256SUMS.asc` and `release-key.asc` into one folder and run there:

```bash
gpg --import release-key.asc
gpg --verify SHA256SUMS.asc SHA256SUMS
shasum -a 256 --check --ignore-missing SHA256SUMS
```

The second command must say "Good signature" and show this fingerprint, and the third must say "OK" for the zip:

`18DC FBE8 E248 B2BE CA80  8A00 0E66 5934 BE29 0047`

GPG may also warn that the key is not certified with a trusted signature. That is normal: it means you have not told GPG that you trust this key. The same key signs eCash Nest and ECX Signer.

## Status

Veil is new. It is not signed by Apple or reviewed by anyone outside the project, so please use it with small amounts.

## For developers

- `npm start` runs it, `npm test` runs the tests, `npm run pack` builds the Mac app in `dist/`.
- `build/thunder-orchard` is the zSide node (version 0.19.4, MIT, LayerTwo Labs). It is not in git: copy it from BitWindow, or build it from [thunder-orchard](https://github.com/iwakura-rein/thunder-orchard), before running or packaging.
- A wallet file is `~/Veil Wallets/<name>.zside`: a JSON header line, then the gzipped wallet encrypted with AES-256-GCM under an Argon2id key (`src/vault.js`). Veil used to be called zSide Wallet; `src/migrate.js` moves the old folders over the first time Veil opens.
- All wallets share one zSide node and one copy of the blockchain (`src/engine.js`, `src/runner.js`). The node works for one wallet at a time; clicking a tab restarts it with that wallet. Only the wallet in use is unpacked, in the app's own folder, because the node can only read unencrypted keys. It is encrypted again when you switch, close or quit. Meanwhile its labels, payments and history are also saved to the encrypted file as they change, so after a crash the unpacked copy is removed the next time Veil starts, before any password is asked.
- The BitWindow tab shows the wallet inside BitWindow instead, through the zSide node on `127.0.0.1:6098`.
- eCash data comes from an enforcer: BitWindow's (`127.0.0.1:50051`), your own, or the public one at seed.ecash.eu.com. `src/relay.js` sits between the node and an enforcer on the internet and repeats failed requests, because the node starts its first sync over at any single failure.
- `src/node.js` lists every node command the app may use. `src/history.js` rebuilds the history and has no network access. `src/spend.js` prepares payments: amounts, addresses, coin choice and the exact transaction to sign. A payment is fixed on the review page and can be confirmed once. `src/labels.js` carries labels over.
- `src/update.js` asks GitHub for the latest release. A release counts only if its tag looks like `v1.2.3`, matching the version in `package.json`, and it is not a draft or pre-release. A line in the release notes that starts with `Urgent:` shows the red bar with that text.
- The logo is `ui/logo.svg`; the app icon is made from `build/icon.svg`.
- `ZSIDE_SHOT=folder npx electron . --user-data-dir=folder/data` clicks through every page and saves pictures. They show the real wallet, so do not share them.
- `test/create.js` creates, uses, reopens and restores wallets through the screens. `test/pay.js` makes every kind of payment through the screens. Both only run on a private practice chain (`ZSIDE_NET=regtest`).

Includes Open Sans and Inconsolata (SIL Open Font License) and qrcode-generator by Kazuhiko Arase (MIT), plus noble-hashes, scure-base and scure-bip39 by Paul Miller (MIT), hash-wasm by Dani Biró (MIT) and zxcvbn by Dropbox (MIT). Their licences are in `licenses/` and inside the app.

## License

MIT
