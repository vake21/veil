const test = require('node:test'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
test('the scripts of the pages have no mistakes that stop them from loading', () => {
  const ui = path.join(__dirname, '..', 'ui'); for (const f of fs.readdirSync(ui).filter((x) => x.endsWith('.js'))) new vm.Script(fs.readFileSync(path.join(ui, f), 'utf8'), { filename: f });
});
