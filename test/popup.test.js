const { test } = require('node:test');
const assert = require('node:assert');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const { fakeChrome } = require('./fakechrome');

const root = path.join(__dirname, '..');
const ids = JSON.parse(fs.readFileSync(path.join(root, 'recipes/index.json')));
const recipes = ids.map((id) => JSON.parse(fs.readFileSync(path.join(root, `recipes/${id}.json`))));
const autoSites = recipes.filter((r) => !r.manual);
const html = fs.readFileSync(path.join(root, 'src/popup.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/, '');
const js = fs.readFileSync(path.join(root, 'src/popup.js'), 'utf8');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

async function open(opts = {}) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://me/src/popup.html' });
  const w = dom.window;
  const chrome = fakeChrome(opts);
  chrome.runtime.sendMessage = async (msg) => {
    chrome.log.push(['send', msg]);
    if (msg.type === 'recipes') return recipes;
    return { ok: true };
  };
  w.chrome = chrome;
  w.eval(js);
  await tick();
  return { w, chrome, doc: w.document, text: (sel) => [...w.document.querySelectorAll(sel)].map((n) => n.textContent.trim()) };
}
const allHosts = [...new Set(autoSites.flatMap((r) => r.hosts))];
const results = (status) => Object.fromEntries(autoSites.map((r) => [`r:${r.id}`, { status, at: Date.now() }]));

test('first run: one big button, every site not set up, manual sites apart', async () => {
  const { doc, text } = await open();
  assert.strictEqual(doc.getElementById('summary').textContent, 'Not set up yet');
  assert.deepStrictEqual(text('#hero button'), ['Turn off everywhere']);
  assert.strictEqual(doc.querySelectorAll('#sites > li').length, autoSites.length);
  assert.ok(text('#sites .pill').every((t) => t === 'Not set up'));
  assert.deepStrictEqual(text('#manual .name'), recipes.filter((r) => r.manual).map((r) => r.name));
  assert.strictEqual(doc.querySelectorAll('.panel').length, 0, 'nothing expanded at first');
});

test('turn off everywhere asks once for every site, after saving what it asked for', async () => {
  const { doc, chrome } = await open();
  doc.querySelector('#hero button').click();
  await tick();
  const req = chrome.log.find((l) => l[0] === 'request');
  assert.deepStrictEqual([...req[1]].sort(), [...allHosts].sort());
  assert.deepStrictEqual([...req[2].pending.ids], autoSites.map((r) => r.id), 'pending saved before the prompt');
  assert.ok(Date.now() - req[2].pending.at < 5000);
  assert.ok(!('batch' in req[2]), 'the worker owns the batch');
  const run = chrome.log.find((l) => l[0] === 'send' && l[1].type === 'run');
  assert.strictEqual(run[1].mode, 'apply');
  assert.strictEqual(run[1].ids.length, autoSites.length);
});

test('a declined prompt changes nothing and says so', async () => {
  const { doc, chrome } = await open({ grant: false });
  doc.querySelector('#hero button').click();
  await tick();
  assert.ok(!chrome.log.some((l) => l[0] === 'send' && l[1].type === 'run'));
  doc.querySelector('#sites .row').click();
  await tick();
  assert.match(doc.querySelector('.panel p').textContent, /No access given/);
});

test('a site with training on sorts first and is counted', async () => {
  const local = results('already');
  local['r:linkedin'] = { status: 'needs_change', at: Date.now() };
  const { doc, text } = await open({ granted: allHosts, local });
  assert.strictEqual(text('#sites .name')[0], 'LinkedIn');
  assert.strictEqual(text('#sites .pill')[0], 'On');
  assert.strictEqual(doc.getElementById('summary').textContent, `Off on ${autoSites.length - 1} of ${autoSites.length} · 1 needs a look`);
});

test('all off shows a quiet check-again bar', async () => {
  const { doc, text } = await open({ granted: allHosts, local: results('changed') });
  assert.strictEqual(doc.getElementById('summary').textContent, `Off on all ${autoSites.length} sites`);
  assert.deepStrictEqual(text('#hero button'), ['Check again']);
  assert.ok(doc.getElementById('hero').classList.contains('compact'));
});

test('progress survives closing and opening the popup', async () => {
  const { doc, text } = await open({ granted: allHosts, session: {
    work: { running: { id: 'claude', stage: 'confirming' }, waiting: ['gemini', 'github'] },
    batch: ['chatgpt', 'claude', 'gemini', 'github'] } });
  assert.match(text('#hero .now')[0], /^2 of 4 · Claude$/);
  assert.strictEqual(doc.querySelector('[role=progressbar]').getAttribute('aria-valuenow'), '1');
  const claude = [...doc.querySelectorAll('#sites > li')].find((li) => li.textContent.includes('Claude'));
  assert.match(claude.querySelector('.pill').textContent, /Working/);
});

test('an open row explains the result and offers remove access', async () => {
  const local = results('already');
  local['r:chatgpt'] = { status: 'signed_out', at: Date.now() };
  const { doc, chrome } = await open({ granted: allHosts, local });
  const row = [...doc.querySelectorAll('#sites .row')].find((b) => b.textContent.includes('ChatGPT'));
  row.click();
  await tick();
  assert.strictEqual(row.isConnected ? row.getAttribute('aria-expanded') : doc.querySelector('[data-key="row-chatgpt"]').getAttribute('aria-expanded'), 'true');
  const panel = doc.getElementById('p-chatgpt');
  assert.match(panel.textContent, /signed out of ChatGPT/);
  const rm = [...panel.querySelectorAll('button')].find((b) => b.textContent === 'Remove access');
  rm.click();
  await tick();
  assert.ok(chrome.log.some((l) => l[0] === 'send' && l[1].type === 'forget' && l[1].id === 'chatgpt'));
});

test('weekly check is off until turned on, and turning it on is saved', async () => {
  const { doc, chrome } = await open();
  const box = doc.getElementById('weekly');
  assert.strictEqual(box.checked, false);
  box.checked = true;
  box.dispatchEvent(new doc.defaultView.Event('change'));
  await tick();
  assert.strictEqual(chrome.storage._local.settings.weekly, true);
});

test('turn off everywhere skips sites that are already off', async () => {
  const local = results('needs_change');
  local['r:chatgpt'] = { status: 'already', at: Date.now() };
  const { doc, chrome } = await open({ local, granted: allHosts });
  doc.querySelector('#hero button').click();
  await tick();
  const run = chrome.log.find((l) => l[0] === 'send' && l[1].type === 'run');
  assert.ok(!run[1].ids.includes('chatgpt'));
  assert.strictEqual(run[1].ids.length, autoSites.length - 1);
});

test('a declined prompt clears what was waiting', async () => {
  const { doc, chrome } = await open({ grant: false });
  doc.querySelector('#hero button').click();
  await tick();
  assert.strictEqual(chrome.storage._session.pending, null);
});

test('a bad reply from the worker shows a message instead of hanging', async () => {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://me/src/popup.html' });
  const chrome = fakeChrome({});
  chrome.runtime.sendMessage = async () => undefined;
  dom.window.chrome = chrome;
  dom.window.eval(js);
  await tick();
  assert.match(dom.window.document.getElementById('summary').textContent, /Couldn't load/);
});
