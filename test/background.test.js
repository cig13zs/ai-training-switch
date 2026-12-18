const { test } = require('node:test');
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { fakeChrome, event } = require('./fakechrome');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// Loads the worker with fake tabs. `pages` maps a settings URL to where the tab ends up
// and what the injected engine returns there.
function worker({ granted = [], pages = {}, local = {}, session = {}, windows = [{ id: 1, focused: true, incognito: false }] } = {}) {
  const chrome = fakeChrome({ granted, local, session });
  let nextTab = 10;
  const tabs = new Map();
  chrome.windows = { async getAll() { return windows; } };
  chrome.tabs = {
    onUpdated: event(),
    async create({ url, windowId }) {
      const id = nextTab++;
      const p = pages[url] || {};
      tabs.set(id, { id, url: 'endsAt' in p ? p.endsAt : url, windowId });
      chrome.log.push(['open', url, windowId]);
      setTimeout(() => chrome.tabs.onUpdated.fire(id, { status: 'complete' }), 1);
      return { id };
    },
    async get(id) { return tabs.get(id); },
    async remove(id) { tabs.delete(id); chrome.log.push(['close', id]); },
  };
  chrome.scripting = {
    async executeScript({ target, args: [recipe, mode] }) {
      chrome.log.push(['inject', recipe.id, mode]);
      const p = pages[recipe.settingsUrl] || {};
      const out = typeof p.result === 'function' ? p.result(mode) : p.result;
      return [{ result: out || { status: 'already' } }];
    },
  };
  const realSetTimeout = setTimeout;
  const ctx = {
    chrome, console, URL, Promise, Date, Set, Map,
    setInterval: () => 0, clearInterval: () => {}, clearTimeout,
    // Skip the two-second wait before the second read.
    setTimeout: (f, ms) => realSetTimeout(f, ms >= 1000 ? 1 : ms),
    fetch: async (p) => ({ json: async () => JSON.parse(read(p)) }),
  };
  ctx.importScripts = (f) => vm.runInContext(read(`src/${f}`), ctx);
  vm.createContext(ctx);
  vm.runInContext(read('src/background.js'), ctx);
  const send = (msg) => new Promise((resolve) => chrome.runtime.onMessage.fns[0](msg, { id: 'me' }, resolve));
  const idle = async () => { for (let i = 0; i < 200 && (chrome.storage._session.work?.running || chrome.storage._session.work?.waiting?.length || i < 3); i++) await tick(10); };
  return { chrome, send, idle, tabs };
}
const recipe = (id) => JSON.parse(read(`recipes/${id}.json`));

test('runs sites one at a time, confirms with a second read and closes every tab', async () => {
  const gpt = recipe('chatgpt'); const claude = recipe('claude');
  const { chrome, send, idle, tabs } = worker({
    granted: [...gpt.hosts, ...claude.hosts],
    pages: { [gpt.settingsUrl]: { result: (m) => ({ status: m === 'apply' ? 'changed' : 'already' }) } },
  });
  await send({ type: 'run', ids: ['chatgpt', 'claude'], mode: 'apply' });
  await idle();
  const injects = chrome.log.filter((l) => l[0] === 'inject').map((l) => `${l[1]}:${l[2]}`);
  assert.deepStrictEqual(injects, ['chatgpt:apply', 'chatgpt:check', 'claude:apply']);
  assert.strictEqual(chrome.storage._local['r:chatgpt'].status, 'changed');
  assert.strictEqual(chrome.storage._local['r:claude'].status, 'already');
  assert.strictEqual(tabs.size, 0, 'no tab left open');
});

test('a press twice in a row runs once', async () => {
  const gpt = recipe('chatgpt');
  const { chrome, send, idle } = worker({ granted: gpt.hosts });
  await send({ type: 'run', ids: ['chatgpt'], mode: 'apply' });
  await send({ type: 'run', ids: ['chatgpt'], mode: 'apply' });
  await idle();
  assert.strictEqual(chrome.log.filter((l) => l[0] === 'inject').length, 1);
});

test('a redirect to a login page on another domain is signed out and nothing is injected', async () => {
  const g = recipe('gemini');
  const { chrome, send, idle } = worker({ granted: g.hosts, pages: { [g.settingsUrl]: { endsAt: undefined } } });
  // undefined url = Chrome hides it, because the tab left the site we have access to
  await send({ type: 'run', ids: ['gemini'], mode: 'apply' });
  await idle();
  assert.strictEqual(chrome.storage._local['r:gemini'].status, 'signed_out');
  assert.ok(!chrome.log.some((l) => l[0] === 'inject'));
});

test('a login path on the same site is signed out too', async () => {
  const gh = recipe('github');
  const { chrome, send, idle } = worker({ granted: gh.hosts, pages: { [gh.settingsUrl]: { endsAt: 'https://github.com/login?return_to=x' } } });
  await send({ type: 'run', ids: ['github'], mode: 'check' });
  await idle();
  assert.strictEqual(chrome.storage._local['r:github'].status, 'signed_out');
});

test('without access it opens nothing', async () => {
  const { chrome, send, idle } = worker();
  await send({ type: 'run', ids: ['chatgpt'], mode: 'apply' });
  await idle();
  assert.ok(!chrome.log.some((l) => l[0] === 'open'));
  assert.strictEqual(chrome.storage._local['r:chatgpt'].status, 'no_access');
});

test('never uses an incognito window, and waits when there is no normal one', async () => {
  const gpt = recipe('chatgpt');
  const { chrome, send, idle } = worker({ granted: gpt.hosts, windows: [{ id: 5, incognito: true, focused: true }] });
  await send({ type: 'run', ids: ['chatgpt'], mode: 'apply' });
  await idle();
  assert.ok(!chrome.log.some((l) => l[0] === 'open'));
  assert.strictEqual(chrome.storage._local['r:chatgpt'].reason, 'no_window');
});

test('badge counts only sites where training is on', async () => {
  const gpt = recipe('chatgpt'); const gh = recipe('github');
  const { chrome, send, idle } = worker({
    granted: [...gpt.hosts, ...gh.hosts],
    pages: { [gpt.settingsUrl]: { result: { status: 'needs_change' } }, [gh.settingsUrl]: { endsAt: 'https://github.com/login' } },
  });
  await send({ type: 'run', ids: ['chatgpt', 'github'], mode: 'check' });
  await idle();
  const badges = chrome.log.filter((l) => l[0] === 'badge').map((l) => l[1]);
  assert.strictEqual(badges.at(-1), '1');
});

test('weekly check only reads', async () => {
  const all = JSON.parse(read('recipes/index.json')).map(recipe).filter((r) => !r.manual);
  const { chrome, idle } = worker({ granted: all.flatMap((r) => r.hosts), local: { settings: { weekly: true } } });
  chrome.alarms.onAlarm.fire({ name: 'weekly' });
  await idle();
  const injects = chrome.log.filter((l) => l[0] === 'inject');
  assert.ok(injects.length > 0 && injects.every((l) => l[2] === 'check'));
});

test('weekly check stays off until it is turned on', async () => {
  const gpt = recipe('chatgpt');
  for (const local of [{}, { settings: { weekly: false } }]) {
    const { chrome, idle } = worker({ granted: gpt.hosts, local });
    chrome.alarms.onAlarm.fire({ name: 'weekly' });
    await idle();
    assert.ok(!chrome.log.some((l) => l[0] === 'open'));
  }
});

test('access given while the popup was closed still starts the work', async () => {
  const gpt = recipe('chatgpt');
  const { chrome, idle } = worker({ session: { pending: { ids: ['chatgpt'], at: Date.now() } } });
  chrome.perms.add(gpt.hosts[0]);
  chrome.permissions.onAdded.fire({ origins: gpt.hosts });
  await idle();
  assert.ok(chrome.log.some((l) => l[0] === 'inject' && l[1] === 'chatgpt' && l[2] === 'apply'));
});

test('an old or unrelated permission grant does not start anything', async () => {
  const gpt = recipe('chatgpt'); const gh = recipe('github');
  const stale = worker({ session: { pending: { ids: ['chatgpt'], at: Date.now() - 10 * 60000 } } });
  stale.chrome.perms.add(gpt.hosts[0]);
  stale.chrome.permissions.onAdded.fire({ origins: gpt.hosts });
  await stale.idle();
  assert.ok(!stale.chrome.log.some((l) => l[0] === 'inject'));
  const other = worker({ session: { pending: { ids: ['chatgpt'], at: Date.now() } } });
  other.chrome.perms.add(gh.hosts[0]);
  other.chrome.permissions.onAdded.fire({ origins: gh.hosts });
  await other.idle();
  assert.ok(!other.chrome.log.some((l) => l[0] === 'inject'));
});

test('remove access drops the permission and the result', async () => {
  const gpt = recipe('chatgpt');
  const { chrome, send } = worker({ granted: gpt.hosts, local: { 'r:chatgpt': { status: 'already', at: 1 } } });
  await send({ type: 'forget', id: 'chatgpt' });
  assert.ok(!chrome.perms.has(gpt.hosts[0]));
  assert.ok(!('r:chatgpt' in chrome.storage._local));
});

test('turning the weekly check on moves the next check a week from now', async () => {
  const { chrome } = worker({});
  await chrome.storage.local.set({ settings: { weekly: true } });
  await new Promise((r) => setTimeout(r, 20));
  const i = chrome.log.findIndex((l) => l[0] === 'clear' && l[1] === 'weekly');
  const made = chrome.log.findIndex((l, n) => n > i && l[0] === 'alarm' && l[1] === 'weekly');
  assert.ok(i >= 0 && made > i);
  assert.strictEqual(chrome.log[made][2].delayInMinutes, 7 * 24 * 60);
});

test('a failure before anything was pressed is never reported as turned off', async () => {
  const gpt = recipe('chatgpt');
  const { chrome, send, idle } = worker({ granted: gpt.hosts, pages: { [gpt.settingsUrl]: { result: { status: 'failed' } } } });
  await send({ type: 'run', ids: ['chatgpt'], mode: 'apply' });
  await idle();
  assert.strictEqual(chrome.storage._local['r:chatgpt'].status, 'failed');
  assert.strictEqual(chrome.log.filter((l) => l[0] === 'inject').length, 1, 'no second visit');
});

test('weekly check and badge ignore sites marked as not used, and old results for step-only sites', async () => {
  const gpt = recipe('chatgpt'); const gh = recipe('github');
  const { chrome, idle } = worker({
    granted: [...gpt.hosts, ...gh.hosts],
    local: { settings: { weekly: true }, skip: ['chatgpt'], 'r:x': { status: 'needs_change', at: 1 }, 'r:chatgpt': { status: 'needs_change', at: 1 } },
    pages: { [gh.settingsUrl]: { result: { status: 'already' } } },
  });
  chrome.runtime.onInstalled.fire({ reason: 'update' });
  chrome.alarms.onAlarm.fire({ name: 'weekly' });
  await idle();
  assert.ok(!chrome.log.some((l) => l[0] === 'inject' && l[1] === 'chatgpt'));
  assert.ok(!('r:x' in chrome.storage._local), 'old step-only result dropped');
  assert.strictEqual(chrome.log.filter((l) => l[0] === 'badge').at(-1)[1], '');
});
