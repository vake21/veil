// Runs the zSide node: starts it, restarts it if it stops, and shuts it down with the app.
'use strict';
const { spawn, execFileSync } = require('node:child_process'), fs = require('node:fs'), path = require('node:path'), net = require('node:net'), dgram = require('node:dgram');
const { through } = require('./relay');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const freeTcp = () => new Promise((ok, no) => { const s = net.createServer(); s.once('error', no); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const freeUdp = () => new Promise((ok, no) => { const s = dgram.createSocket('udp4'); s.once('error', no); s.bind(0, () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

class Runner {
  // dir: holds the blockchain.  keys: the folder of the wallet in use.  enforcer: a function giving the address in use right now
  constructor({ binary, dir, enforcer, peers = () => [], network = 'mainnet', onPort }) { Object.assign(this, { binary, dir, enforcer, peers, network, onPort }); this.child = null; this.wanted = false; this.why = ''; this.fails = 0; this.pidFile = path.join(dir, 'node.pid'); }

  // The recovery phrase is handed to the node in a file only this user can read, and removed once the node has it
  static writeSeed(dir, words) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(path.join(dir, 'first-start'), words, { mode: 0o600 }); }
  static seedTaken(dir) { fs.rmSync(path.join(dir, 'first-start'), { force: true }); }
  async use(keys) { await this.stop(); this.keys = keys; this.why = ''; this.fails = 0; await this.start(); }

  // A node left over from a crash would fight over the same files
  static async clearLeftover(dir) {
    const pidFile = path.join(dir, 'node.pid'); let pid; try { pid = Number(fs.readFileSync(pidFile, 'utf8')); } catch { return; }
    if (pid > 1 && alive(pid)) { let cmd = ''; try { cmd = execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }); } catch { /* gone */ } if (cmd.includes(path.join(dir, 'chain'))) { process.kill(pid, 'SIGTERM'); for (let i = 0; i < 50 && alive(pid); i++) await wait(100); if (alive(pid)) process.kill(pid, 'SIGKILL'); } }
    fs.rmSync(pidFile, { force: true });
  }

  async start() {
    this.wanted = true; if (this.child || this.starting) return; this.starting = true;
    try {
      await Runner.clearLeftover(this.dir);
      const chain = path.join(this.dir, 'chain'), keys = this.keys, seedFile = path.join(keys, 'first-start'); for (const d of [chain, keys]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
      const rpc = await freeTcp(), p2p = await freeUdp(), enforcer = await through(this.enforcer()); if (!this.wanted) return;
      const args = ['--headless', '--network', this.network, '--datadir', chain, '--wallet-dir', keys, '--mainchain-grpc-url', enforcer, '--net-addr', '0.0.0.0:' + p2p, '--rpc-addr', '127.0.0.1:' + rpc, '--private-rpc-addr', '127.0.0.1:' + rpc, '--log-level', 'DEBUG', ...this.peers().flatMap((p) => ['--add-peer', p])];
      if (fs.existsSync(seedFile)) args.push('--mnemonic-seed-phrase-path', seedFile);
      const c = this.child = spawn(this.binary, args, { stdio: ['ignore', 'pipe', 'pipe'] }), began = Date.now(); let tail = '';
      this.progress = null;
      // The node says how many eCash block headers it still has to fetch. It asks for them newest first, so the first number is the whole job.
      const keep = (d) => { tail = (tail + d).slice(-4000); const m = [...String(d).matchAll(/\((\d+) remaining\)/g)].at(-1); if (m) { const left = Number(m[1]); this.progress = { left, all: Math.max(left, this.progress?.all || 0) }; } }; c.stdout.on('data', keep); c.stderr.on('data', keep);
      if (c.pid) fs.writeFileSync(this.pidFile, String(c.pid));
      let over = false; const ended = () => {
        if (over) return; over = true; fs.rmSync(this.pidFile, { force: true }); if (this.child === c) this.child = null; if (!this.wanted) return;
        this.fails = Date.now() - began > 60000 ? 1 : this.fails + 1;
        // Other zSide nodes time out all the time, which says nothing about the enforcer
        const said = tail.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter((l) => l.trim() && !/net_task|net::peer|lib\/net\/| DEBUG /.test(l)).join('\n');
        this.why = /connect error|Connection refused|transport error|dns error|timed out|tonic|status: /i.test(said) ? 'enforcer' : 'stopped'; this.tail = said.slice(-600);
        this.timer = setTimeout(() => this.start(), Math.min(20000, 2000 * this.fails));
      };
      c.once('exit', ended); c.once('error', (e) => { tail += e.message; ended(); });
      this.onPort('http://127.0.0.1:' + rpc);
    } finally { this.starting = false; }
  }

  async stop() {
    this.wanted = false; clearTimeout(this.timer); for (let i = 0; i < 50 && this.starting; i++) await wait(50);
    const c = this.child; if (!c) return;
    const gone = new Promise((r) => c.once('exit', r)); c.kill('SIGTERM'); if (!(await Promise.race([gone.then(() => true), wait(6000)]))) { c.kill('SIGKILL'); await gone; } this.child = null;
  }
  async restart() { await this.stop(); this.why = ''; this.fails = 0; await this.start(); }
}
module.exports = { Runner };
