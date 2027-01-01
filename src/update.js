// Looks for a newer release of Veil on GitHub. It only tells the user: nothing is downloaded or installed.
'use strict';
const REPO = 'vake21/veil', LATEST = `https://api.github.com/repos/${REPO}/releases/latest`, DAY = 24 * 3600 * 1000, VERSION = /^v?(\d{1,6}\.\d{1,6}\.\d{1,6})$/;

const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
// Release notes as plain text, without the Markdown signs
const plain = (text) => text.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/\*\*|__|`/g, '').replace(/^\s*[-*+]\s+/gm, '\u2022 ').replace(/\n{3,}/g, '\n\n').trim();
// What GitHub answered, or null if it is not a proper release. A line that starts with "Urgent:" makes it urgent.
function read(r) {
  const version = VERSION.exec(typeof r?.tag_name === 'string' ? r.tag_name : '')?.[1]; if (!version || r.draft || r.prerelease) return null;
  const notes = plain(typeof r.body === 'string' ? r.body.slice(0, 20000) : '').slice(0, 5000), urgent = /^Urgent:[ \t]*(\S.*)$/im.exec(notes)?.[1].slice(0, 300) || '';
  return { version, tag: r.tag_name, notes, urgent };
}

class Updates {
  // fetch: null means never look (tests). changed is called when there is something else to show.
  constructor({ version, store, fetch, url = LATEST, changed = () => {}, now = Date.now }) { Object.assign(this, { version, store, fetch, url, changed, now, busy: null }); }
  get saved() { return this.store.get('update', {}); }
  get notice() { const l = this.saved.latest; return l && VERSION.test(l.tag) && newer(l.version, this.version) ? l : null; }
  // Built here from the checked version number, so an answer can never send anyone to another site
  get page() { return `https://github.com/${REPO}/releases/` + (this.notice ? 'tag/' + this.notice.tag : 'latest'); }
  info() { const { auto = true, at = 0 } = this.saved, n = this.notice; return { version: this.version, auto, at, latest: n && n.version }; }
  setAuto(on) { this.saved.auto = on === true; this.store.save(); this.tick(); return this.info(); }
  due() { const { auto = true, at = 0 } = this.saved; return auto && Math.abs(this.now() - at) >= DAY; }
  tick() { return this.fetch && this.due() ? this.check() : null; }
  start() { setTimeout(() => this.tick(), 5000).unref(); setInterval(() => this.tick(), 3600 * 1000).unref(); } // after a failure it tries again in an hour
  check() { return (this.busy ??= this.look().finally(() => { this.busy = null; })); }
  async look() {
    const before = JSON.stringify(this.notice);
    try {
      if (!this.fetch) throw new Error('off');
      const r = await this.fetch(this.url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Veil' }, credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (r.status === 404) this.saved.latest = null; // nothing released yet
      else { const l = r.ok ? read(await r.json()) : null; if (!l) throw new Error('no answer'); this.saved.latest = l; }
      this.saved.at = this.now(); this.store.save();
    } catch { return { ...this.info(), error: 'Could not reach GitHub. Try again later.' }; }
    if (JSON.stringify(this.notice) !== before) this.changed();
    return this.info();
  }
}
module.exports = { Updates, newer, read, plain };
