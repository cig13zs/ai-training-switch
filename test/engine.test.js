const { test } = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');

const engineSrc = fs.readFileSync(path.join(__dirname, '../src/engine.js'), 'utf8');

function page(html, url = 'https://example.com/settings') {
  const dom = new JSDOM(`<body>${html}</body>`, { url, runScripts: 'outside-only' });
  const w = dom.window;
  if (!w.CSS) w.CSS = { escape: (s) => s.replace(/"/g, '\\"') };
  w.eval(engineSrc.replace(/if \(typeof module[\s\S]*$/, ''));
  return w;
}

const recipe = (extra = {}) => ({ labels: ['Improve the model'], wantOn: false, timeoutMs: 1500, ...extra });

test('turns off an aria switch that is on', async () => {
  const w = page(`<div><span>Improve the model for everyone</span>
    <button role="switch" aria-checked="true" onclick="this.setAttribute('aria-checked','false')"></button></div>`);
  w.document.querySelector('button').addEventListener('click', (e) => e.target.setAttribute('aria-checked', 'false'));
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'apply')) }, { status: 'changed' });
});

test('check mode reports without clicking', async () => {
  const w = page(`<label><input type="checkbox" checked> Improve the model for everyone</label>`);
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'check')) }, { status: 'needs_change' });
  assert.strictEqual(w.document.querySelector('input').checked, true);
});

test('already off', async () => {
  const w = page(`<input id="t" type="checkbox"><label for="t">Improve the model for everyone</label>`);
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'apply')) }, { status: 'already' });
});

test('refuses when two controls match', async () => {
  const w = page(`<label><input type="checkbox" checked> Improve the model</label>
    <label><input type="checkbox" checked> Improve the model (voice)</label>`);
  const r = await w.runRecipe(recipe(), 'apply');
  assert.strictEqual(r.status, 'ambiguous');
  assert.ok([...w.document.querySelectorAll('input')].every((i) => i.checked));
});

test('reports not_found instead of guessing', async () => {
  const w = page(`<label><input type="checkbox" checked> Dark mode</label>`);
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'apply')) }, { status: 'not_found' });
});

test('reports failed when the click does nothing', async () => {
  const w = page(`<div><span>Improve the model</span><button role="switch" aria-checked="true"></button></div>`);
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'apply')) }, { status: 'failed', reason: 'no_flip' });
});

test('detects a sign-in page', async () => {
  const w = page(`<p>Log in</p>`, 'https://chatgpt.com/auth/login');
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe({ signedOutUrlParts: ['/auth/login'] }), 'apply')) }, { status: 'signed_out' });
});

test('waits for a switch that renders late', async () => {
  const w = page(`<div id="root"></div>`);
  setTimeout(() => {
    w.document.getElementById('root').innerHTML = `<label><input type="checkbox" checked> Improve the model</label>`;
  }, 200);
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe({ timeoutMs: 2000 }), 'apply')) }, { status: 'changed' });
});

test('every recipe file is well formed', () => {
  const dir = path.join(__dirname, '../recipes');
  const ids = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json')));
  for (const id of ids) {
    const r = JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`)));
    assert.strictEqual(r.id, id);
    assert.match(r.settingsUrl, /^https:\/\//);
    assert.match(r.source, /^https:\/\//, `${id} cites a source`);
    assert.match(r.checkedAgainstHelp, /^\d{4}-\d{2}-\d{2}$/, `${id} has a check date`);
    assert.ok(r.sourceNote, `${id} says what the source showed`);
    if (!r.manual) {
      assert.ok(r.labels.length, `${id} has labels`);
      for (const h of r.hosts) assert.ok(manifest.optional_host_permissions.includes(h), `${id} host in manifest`);
      assert.ok(r.hosts.some((h) => r.settingsUrl.startsWith(h.replace('/*', ''))), `${id} url covered by host`);
    }
  }
});

test('ignores a lone switch inside a long block that only mentions the label', async () => {
  const long = 'Some long help text that mentions Improve the model in passing. '.repeat(8);
  const w = page(`<div><p>${long}</p><div><button role="switch" aria-checked="true">Dark mode</button></div></div>`);
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'apply')) }, { status: 'not_found' });
});

// A Gemini-style flow: the box sits in a dialog behind an "On" button,
// and only the "Turn off" button saves it.
function geminiPage({ historyOn = true, boxOn = true } = {}) {
  return page(`
    <button id="hist">${historyOn ? 'On' : 'Off'}</button>
    <button>Deleting history older than 18 months</button>
    <div id="dlg"></div>`);
}
function wireDialog(w, { boxOn = true, closesOnSave = true } = {}) {
  const saved = { box: boxOn, deleted: false };
  w.document.getElementById('hist').addEventListener('click', () => {
    w.document.getElementById('dlg').innerHTML = `
      <label><input id="cc" type="checkbox" ${saved.box ? 'checked' : ''}> Chat content including text &amp; uploads</label>
      <label><input type="checkbox"> Audio and Gemini Live videos &amp; screenshares</label>
      <button id="del">Turn off and delete history</button>
      <button id="off">Turn off</button>`;
    w.document.getElementById('off').addEventListener('click', () => {
      saved.box = w.document.getElementById('cc').checked;
      if (closesOnSave) w.document.getElementById('dlg').innerHTML = '';
    });
    w.document.getElementById('del').addEventListener('click', () => { saved.deleted = true; });
  });
  return saved;
}
const gemini = (extra = {}) => ({
  labels: ['Chat content including text'], wantOn: false, timeoutMs: 3000,
  open: { texts: ['On'], alreadyTexts: ['Off'] },
  confirm: { texts: ['Turn off'], avoidWords: ['delete'] }, ...extra,
});

test('opens the menu, unticks the box and saves with Turn off, never delete', async () => {
  const w = geminiPage();
  const saved = wireDialog(w, { closesOnSave: false });
  assert.deepStrictEqual({ ...(await w.runRecipe(gemini(), 'apply')) }, { status: 'changed' });
  assert.strictEqual(saved.box, false);
  assert.strictEqual(saved.deleted, false);
});

test('reports unconfirmed when the dialog closes after saving', async () => {
  const w = geminiPage();
  const saved = wireDialog(w);
  assert.deepStrictEqual({ ...(await w.runRecipe(gemini(), 'apply')) }, { status: 'unconfirmed' });
  assert.strictEqual(saved.box, false);
  assert.strictEqual(saved.deleted, false);
});

test('check mode opens the menu to read but saves nothing', async () => {
  const w = geminiPage();
  const saved = wireDialog(w);
  assert.deepStrictEqual({ ...(await w.runRecipe(gemini(), 'check')) }, { status: 'needs_change' });
  assert.strictEqual(saved.box, true);
});

test('history already off counts as off', async () => {
  const w = geminiPage({ historyOn: false });
  assert.deepStrictEqual({ ...(await w.runRecipe(gemini(), 'apply')) }, { status: 'already' });
});

test('will not press a save button that would delete', async () => {
  const w = geminiPage();
  const saved = wireDialog(w, { closesOnSave: false });
  const r = await w.runRecipe(gemini({ confirm: { texts: ['Turn off and delete history'], avoidWords: ['delete'] } }), 'apply');
  assert.strictEqual(r.status, 'failed');
  assert.strictEqual(saved.deleted, false);
});

// GitHub-style: a plain dropdown, where off means picking "Disabled".
const ghPage = (selected = 'Enabled', extra = '') => page(`
  <div><label for="t">Allow GitHub to use my data for AI model training</label>
  <select id="t"><option value="enabled" ${selected === 'Enabled' ? 'selected' : ''}>Enabled</option>
  <option value="disabled" ${selected === 'Disabled' ? 'selected' : ''}>Disabled</option>${extra}</select></div>`);
const gh = { labels: ['Allow GitHub to use my data for AI model training'], choose: { option: 'Disabled' }, timeoutMs: 1500 };

test('picks Disabled in a dropdown and fires change', async () => {
  const w = ghPage();
  let changed = 0;
  w.document.getElementById('t').addEventListener('change', () => changed++);
  assert.deepStrictEqual({ ...(await w.runRecipe(gh, 'apply')) }, { status: 'changed' });
  assert.strictEqual(w.document.getElementById('t').value, 'disabled');
  assert.strictEqual(changed, 1);
});

test('dropdown already on Disabled counts as off, and check mode does not touch it', async () => {
  assert.deepStrictEqual({ ...(await ghPage('Disabled').runRecipe(gh, 'apply')) }, { status: 'already' });
  const w = ghPage();
  assert.deepStrictEqual({ ...(await w.runRecipe(gh, 'check')) }, { status: 'needs_change' });
  assert.strictEqual(w.document.getElementById('t').value, 'enabled');
});

test('refuses a dropdown with two options of the same name', async () => {
  const w = ghPage('Enabled', '<option value="x">Disabled</option>');
  const r = await w.runRecipe(gh, 'apply');
  assert.strictEqual(r.status, 'failed');
  assert.strictEqual(w.document.getElementById('t').value, 'enabled');
});

test('a press only counts as done when a fresh load shows it', () => {
  const { afterRecheck } = require('../src/engine.js');
  assert.deepStrictEqual(afterRecheck({ status: 'changed' }, { status: 'already' }), { status: 'changed' });
  assert.deepStrictEqual(afterRecheck({ status: 'changed' }, { status: 'needs_change' }), { status: 'failed', reason: 'did_not_stick' });
  assert.deepStrictEqual(afterRecheck({ status: 'unconfirmed' }, { status: 'already' }), { status: 'changed' });
  assert.deepStrictEqual(afterRecheck({ status: 'changed' }, { status: 'signed_out' }), { status: 'unconfirmed' });
  assert.deepStrictEqual(afterRecheck({ status: 'not_found' }, { status: 'already' }), { status: 'not_found' });
});

test('turns a switch on when the recipe wants it on (Tumblr-style label with a blog name)', async () => {
  const w = page('<div><span>Prevent third-party sharing for my-blog</span><button role="switch" aria-checked="false"></button></div>');
  w.document.querySelector('button').addEventListener('click', (e) => e.target.setAttribute('aria-checked', 'true'));
  const r = await w.runRecipe({ labels: ['Prevent third-party sharing for'], wantOn: true, timeoutMs: 1500 }, 'apply');
  assert.deepStrictEqual({ ...r }, { status: 'changed' });
});

test('ignores a hidden copy of the switch', async () => {
  const w = page(`<div hidden><label><input type="checkbox" checked> Improve the model</label></div>
    <div style="display:none"><label><input type="checkbox" checked> Improve the model</label></div>
    <label><input id="real" type="checkbox" checked> Improve the model</label>`);
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'apply')) }, { status: 'changed' });
  assert.strictEqual(w.document.getElementById('real').checked, false);
});

test('a second switch that appears a moment later stops it', async () => {
  const w = page(`<div id="a"><label><input type="checkbox" checked> Improve the model</label></div><div id="b"></div>`);
  setTimeout(() => {
    w.document.getElementById('b').innerHTML = '<label><input type="checkbox" checked> Improve the model (voice)</label>';
  }, 150);
  const r = await w.runRecipe(recipe(), 'apply');
  assert.strictEqual(r.status, 'ambiguous');
  assert.ok([...w.document.querySelectorAll('input')].every((i) => i.checked));
});

test('"Log in" inside page text is not a sign-out, a Log in button is', async () => {
  const signedIn = page(`<nav><a href="/c/1">How do I log in to my bank</a></nav>
    <label><input type="checkbox"> Improve the model</label>`);
  const r1 = await signedIn.runRecipe(recipe({ signedOutText: ['Log in'] }), 'check');
  assert.strictEqual(r1.status, 'already');
  const signedOutPage = page(`<button>Log in</button>`);
  const r2 = await signedOutPage.runRecipe(recipe({ signedOutText: ['Log in'] }), 'check');
  assert.strictEqual(r2.status, 'signed_out');
});

test('two "Off" buttons elsewhere do not count as Gemini already off', async () => {
  const w = page(`<button>Off</button><button>Off</button>`);
  const r = await w.runRecipe(gemini({ timeoutMs: 1200 }), 'check');
  assert.strictEqual(r.status, 'not_found');
});

test('a switch the site swaps for a new element still counts as changed', async () => {
  const w = page(`<div><span>Improve the model for everyone</span><button role="switch" aria-checked="true"></button></div>`);
  const s = w.document.querySelector('button');
  s.addEventListener('click', () => { const n = s.cloneNode(); n.setAttribute('aria-checked', 'false'); s.replaceWith(n); });
  assert.deepStrictEqual({ ...(await w.runRecipe(recipe(), 'apply')) }, { status: 'changed' });
});

test('a press that looked like it failed counts if the fresh read shows it off', () => {
  const { afterRecheck } = require('../src/engine.js');
  assert.deepStrictEqual(afterRecheck({ status: 'failed', reason: 'no_flip' }, { status: 'already' }), { status: 'changed' });
  assert.deepStrictEqual(afterRecheck({ status: 'failed', reason: 'no_flip' }, { status: 'needs_change' }), { status: 'failed', reason: 'no_flip' });
  // Nothing was pressed, so an "off" read is not something the extension did.
  assert.deepStrictEqual(afterRecheck({ status: 'failed' }, { status: 'already' }), { status: 'failed' });
  assert.deepStrictEqual(afterRecheck({ status: 'failed', reason: 'no_confirm' }, { status: 'already' }), { status: 'failed', reason: 'no_confirm' });
});

test('README site table matches the recipes', () => {
  const { table } = require('../scripts/sites.js');
  const readme = require('fs').readFileSync(require('path').join(__dirname, '..', 'README.md'), 'utf8');
  assert.ok(readme.includes(table()), 'run npm run sites');
});

test('manifest asks for no host that no automatic recipe uses', () => {
  const fs = require('fs'); const path = require('path');
  const root = path.join(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const ids = JSON.parse(fs.readFileSync(path.join(root, 'recipes/index.json'), 'utf8'));
  const used = new Set(ids.flatMap((id) => JSON.parse(fs.readFileSync(path.join(root, `recipes/${id}.json`), 'utf8')).hosts));
  for (const h of manifest.optional_host_permissions) assert.ok(used.has(h), `${h} is unused`);
});
