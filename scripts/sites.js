// Builds the site table in README.md from recipes/. Run `npm run sites` after changing a recipe.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const START = '<!-- sites:start -->';
const END = '<!-- sites:end -->';

function table() {
  const ids = JSON.parse(fs.readFileSync(path.join(root, 'recipes/index.json'), 'utf8'));
  const rows = ids.map((id) => JSON.parse(fs.readFileSync(path.join(root, `recipes/${id}.json`), 'utf8')));
  const line = (r) => {
    const setting = r.manual ? 'By hand, with steps' : (r.tableLabel || r.labels[0] || '').replace(/\|/g, '\\|');
    return `| [${r.name}](${r.settingsUrl}) | ${setting} | ${r.triedOnRealPage ? 'Yes' : 'Not yet'} |`;
  };
  return [START, '| Site | Switch it looks for | Tried on a real account |', '|---|---|---|', ...rows.map(line), END].join('\n');
}

function update() {
  const file = path.join(root, 'README.md');
  const text = fs.readFileSync(file, 'utf8');
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  if (a < 0 || b < 0) throw new Error('README.md is missing the sites markers');
  fs.writeFileSync(file, text.slice(0, a) + table() + text.slice(b + END.length));
}

module.exports = { table, START, END };
if (require.main === module) update();
