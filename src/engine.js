// The one zSide node of this app. Its copy of the blockchain is shared, and it works for one wallet at a time.
'use strict';
const fs = require('node:fs'), path = require('node:path'), { Runner } = require('./runner'), { connect } = require('./node'), phrase = require('./phrase');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class Engine {
  constructor({ home, binary, network, enforcer, peers }) {
    this.now = null; this.target = null; this.note = ''; this.off = false; this.readyFile = path.join(home, 'chain-ready'); this.starter = path.join(home, 'starter');
    this.runner = new Runner({ binary, dir: home, network, enforcer, peers, onPort: (url) => { this.url = url; this.now?.attach(url); } });
  }
  get ready() { return fs.existsSync(this.readyFile); }

  // Makes this the wallet the node works for. The last one asked for wins. Resolves when things have settled.
  want(session) { this.target = session; return (this.work ??= (async () => { try { do await this.loop(); while (this.now !== this.target && !this.off); } finally { this.work = null; } })()); }
  async loop() {
    while (this.now !== this.target) {
      if (this.now) {
        const old = this.now; if (old.wallet.sending) this.note = `Waiting until the payment in \u201c${old.entry.name}\u201d has been sent.`;
        await old.idle(); this.note = ''; if (this.target === old) { old.leaving = false; break; }
        this.now = null; old.detach(); await this.runner.stop(); 
        // If the file cannot be written, the unpacked copy stays and is used the next time
        try { await old.lockAway(); } catch (e) { old.trouble = 'This wallet could not be saved to its file: ' + e.message; } continue;
      }
      if (!this.ready && !(await this.prepare())) continue;
      const next = this.target; if (!next || this.off) { if (this.off) return; continue; }
      try { next.unpack(); } catch (e) { next.trouble = 'This wallet could not be opened: ' + e.message; if (this.target === next) this.target = null; continue; }
      next.trouble = ''; this.now = next; await this.runner.use(next.work);
    }
  }

  // The node can only open a wallet that has seen blocks before if it has those blocks itself. So the blockchain is
  // fetched first, with an empty throwaway wallet.
  async prepare() {
    fs.rmSync(this.starter, { recursive: true, force: true }); Runner.writeSeed(this.starter, phrase.create());
    await this.runner.use(this.starter); let last = 0, since = Date.now();
    while (this.target && !this.off) {
      await wait(1000); let h; try { h = await connect({ zside: this.url, enforcer: this.url }).rpc('getblockcount'); } catch { continue; }
      Runner.seedTaken(this.starter); this.runner.why = ''; this.runner.fails = 0; this.height = h; if (h !== last) { last = h; since = Date.now(); }
      if (h && Date.now() - since > 8000) { fs.writeFileSync(this.readyFile, ''); break; }
    }
    this.height = null; await this.runner.stop(); fs.rmSync(this.starter, { recursive: true, force: true }); return this.ready;
  }
  // The wallet knows blocks that this copy of the blockchain does not have yet, so fetch those first
  async refetch() { const s = this.now; if (!s) return; fs.rmSync(this.readyFile, { force: true }); this.target = null; await this.want(null); if (!this.target) this.want(s); }
  async restart() { if (this.now || this.work) await this.runner.restart(); }
  async shutdown() { await this.want(null); this.off = true; await this.runner.stop(); }
}
module.exports = { Engine };
