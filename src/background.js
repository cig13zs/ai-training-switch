importScripts('engine.js');

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
// Statuses that mean training is (or may be) back on. Only these light the badge.
const BADGE = ['needs_change'];

let recipesCache;
async function loadRecipes() {
  if (!recipesCache) {
    const ids = await (await fetch(chrome.runtime.getURL('recipes/index.json'))).json();
    recipesCache = await Promise.all(ids.map(async (id) =>
      (await fetch(chrome.runtime.getURL(`recipes/${id}.json`))).json()));
  }
  return recipesCache;
}

const hasAccess = (r) => !r.manual && r.hosts.length > 0 && chrome.permissions.contains({ origins: r.hosts });

// ---- One job at a time, so two presses or a press during the weekly check never clash.
// Close tabs a stopped worker left behind before any new job starts.
let chain = Promise.resolve().then(() => closeLeftTabs()).catch(() => {});
const queued = new Set();
function enqueue(id, mode) {
  const key = `${id}:${mode}`;
  if (queued.has(key)) return chain;
  queued.add(key);
  keepAlive();
  setState();
  chain = chain.then(() => job(id, mode)).catch(() => {}).finally(() => { queued.delete(key); setState(); });
  return chain;
}

// Chrome stops an idle worker after 30 seconds. While work is queued, make a cheap
// call every 20 seconds so a long "turn off everywhere" run isn't cut short.
let alive;
function keepAlive() {
  if (alive) return;
  alive = setInterval(() => {
    if (!queued.size) { clearInterval(alive); alive = null; return; }
    chrome.runtime.getPlatformInfo(() => {});
  }, 20000);
}

// The popup reads this to show what is running, even if it was closed and opened again.
let running = null;
function setState() {
  const waiting = [...queued].map((k) => k.split(':')[0]).filter((id) => id !== running?.id);
  const update = { work: { running, waiting } };
  if (!queued.size) update.batch = [];
  return chrome.storage.session.set(update).catch(() => {});
}
function stage(id, text) { running = { id, stage: text }; return setState(); }

async function job(id, mode) {
  const recipe = (await loadRecipes()).find((r) => r.id === id);
  if (!recipe) return;
  let result;
  try {
    result = await runSite(recipe, mode);
  } catch (e) {
    result = { status: 'failed' };
  }
  running = null;
  await saveResult(id, result, mode);
}

async function runSite(recipe, mode) {
  if (recipe.manual) return { status: 'manual' };
  if (!(await hasAccess(recipe))) return { status: 'no_access' };
  await stage(recipe.id, mode === 'apply' ? 'turning_off' : 'checking');
  const result = await runOnce(recipe, mode);
  const pressed = ['changed', 'unconfirmed'].includes(result.status) || result.reason === 'no_flip';
  if (mode !== 'apply' || !pressed) return result;
  // Access can be taken away mid-run ("I don't use this"). Then don't open the site again.
  if (!(await hasAccess(recipe))) return result;
  // Load the page again and only read it, so "Off" means the site kept it.
  await stage(recipe.id, 'confirming');
  await new Promise((r) => setTimeout(r, 2000));
  return afterRecheck(result, await runOnce(recipe, 'check'));
}

// A normal window that is not incognito, so the person's own sign-ins are used.
async function normalWindow() {
  const wins = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const ok = wins.filter((w) => !w.incognito);
  return (ok.find((w) => w.focused) || ok[0])?.id;
}

function waitForLoad(tabId) {
  return new Promise((resolve) => {
    const done = () => { chrome.tabs.onUpdated.removeListener(listener); clearTimeout(timer); resolve(); };
    const listener = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const timer = setTimeout(done, 30000);
    chrome.tabs.onUpdated.addListener(listener);
    // It may have finished loading before the listener was added.
    chrome.tabs.get(tabId).then((t) => { if (t?.status === 'complete') done(); }).catch(() => {});
  });
}

// Did the tab end up somewhere other than the site, like a login page on another domain?
function leftSite(recipe, url) {
  if (!url) return true; // no access to where it went, so it left the site
  let u;
  try { u = new URL(url); } catch { return true; }
  const origins = recipe.hosts.map((h) => new URL(h.replace('/*', '/')).origin);
  if (!origins.includes(u.origin)) return true;
  const lower = url.toLowerCase();
  return (recipe.signedOutUrlParts || []).some((p) => lower.includes(p.toLowerCase()));
}

async function rememberTab(id, add) {
  const { tabs = [] } = await chrome.storage.session.get('tabs');
  const next = add ? [...tabs, id] : tabs.filter((t) => t !== id);
  await chrome.storage.session.set({ tabs: next });
}

async function runOnce(recipe, mode) {
  const windowId = await normalWindow();
  if (windowId === undefined) return { status: 'failed', reason: 'no_window' };
  let tab;
  try {
    tab = await chrome.tabs.create({ url: recipe.settingsUrl, active: false, windowId });
    const loaded = waitForLoad(tab.id);
    await rememberTab(tab.id, true);
    await loaded;
    const now = await chrome.tabs.get(tab.id);
    if (leftSite(recipe, now.url)) return { status: 'signed_out' };
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: runRecipe,
      args: [recipe, mode],
    });
    return res?.result || { status: 'failed' };
  } catch (e) {
    return { status: 'failed' };
  } finally {
    if (tab) {
      await chrome.tabs.remove(tab.id).catch(() => {});
      await rememberTab(tab.id, false).catch(() => {});
    }
  }
}

// If the worker was stopped mid-run, close the tabs it left open.
async function closeLeftTabs() {
  const { tabs = [] } = await chrome.storage.session.get('tabs');
  for (const id of tabs) await chrome.tabs.remove(id).catch(() => {});
  await chrome.storage.session.set({ tabs: [], work: { running: null, waiting: [] } });
}

async function saveResult(id, result, mode) {
  await chrome.storage.local.set({ [`r:${id}`]: { ...result, mode, at: Date.now() } });
  await updateBadge();
}

// The automatic sites the person hasn't marked "I don't use this".
async function inUse() {
  const { skip = [] } = await chrome.storage.local.get('skip');
  return (await loadRecipes()).filter((r) => !r.manual && !skip.includes(r.id));
}

async function updateBadge() {
  const all = await chrome.storage.local.get(null);
  const ids = new Set((await inUse()).map((r) => r.id));
  const bad = Object.entries(all).filter(([k, v]) =>
    k.startsWith('r:') && ids.has(k.slice(2)) && (BADGE.includes(v.status) || v.reason === 'did_not_stick')).length;
  await chrome.action.setBadgeText({ text: bad ? String(bad) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#B3261E' });
}

// ---- Weekly check. It only reads, and only on sites with access given.
// The ids in the current run, for the popup's progress bar. Added to, not replaced,
// so a press during the weekly check keeps the count right.
async function addToBatch(ids) {
  const { batch = [] } = await chrome.storage.session.get('batch');
  const keep = queued.size ? batch : [];
  await chrome.storage.session.set({ batch: [...new Set([...keep, ...ids])] });
}

async function weeklyCheck() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  if (settings.weekly !== true) return; // off until the person turns it on
  await chrome.storage.local.set({ lastWeekly: Date.now() });
  const ids = [];
  for (const r of await inUse()) {
    try { if (await hasAccess(r)) ids.push(r.id); } catch (e) { /* next site */ }
  }
  await addToBatch(ids);
  for (const id of ids) enqueue(id, 'check');
}

async function ensureAlarm() {
  if (!(await chrome.alarms.get('weekly'))) {
    await chrome.alarms.create('weekly', { periodInMinutes: 7 * 24 * 60, delayInMinutes: 7 * 24 * 60 });
  }
  const { lastWeekly = 0 } = await chrome.storage.local.get('lastWeekly');
  if (lastWeekly && Date.now() - lastWeekly > WEEK_MS) weeklyCheck(); // a check was missed while Chrome was closed
  if (!lastWeekly) await chrome.storage.local.set({ lastWeekly: Date.now() });
}

// Results for sites that are now steps only, or gone, would keep the badge red with no row to explain it.
async function dropOldResults() {
  const keep = new Set((await loadRecipes()).filter((r) => !r.manual).map((r) => `r:${r.id}`));
  const all = await chrome.storage.local.get(null);
  for (const k of Object.keys(all)) if (k.startsWith('r:') && !keep.has(k)) await chrome.storage.local.remove(k);
}

chrome.runtime.onInstalled.addListener(async () => { await dropOldResults(); ensureAlarm(); updateBadge(); });

// Turning the weekly check on starts the week from that moment, not from install day.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'local') return;
  const s = changes.settings;
  if (s && s.newValue?.weekly === true && s.oldValue?.weekly !== true) {
    await chrome.alarms.clear('weekly');
    await chrome.alarms.create('weekly', { periodInMinutes: 7 * 24 * 60, delayInMinutes: 7 * 24 * 60 });
  }
  if (changes.skip) updateBadge();
});
chrome.runtime.onStartup.addListener(() => { ensureAlarm(); updateBadge(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'weekly') weeklyCheck(); });

// The popup can close while Chrome shows its permission prompt. It writes which sites
// it asked for first, so the work still starts here once access is given.
// Only a press from the last two minutes counts, and only for the sites this grant covers,
// so access given some other way never changes a setting by itself.
chrome.permissions.onAdded.addListener(async (added) => {
  const { pending } = await chrome.storage.session.get('pending');
  await chrome.storage.session.set({ pending: null });
  if (!pending || !Array.isArray(pending.ids) || Date.now() - pending.at > 120000) return;
  const origins = new Set(added?.origins || []);
  const recipes = await loadRecipes();
  const ids = pending.ids.filter((id) => {
    const r = recipes.find((x) => x.id === id);
    return r && r.hosts.length && r.hosts.every((h) => origins.has(h));
  });
  await addToBatch(ids);
  for (const id of ids) enqueue(id, 'apply');
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  (async () => {
    try {
      const recipes = await loadRecipes();
      if (msg.type === 'recipes') return reply(recipes);
      if (msg.type === 'run' && ['apply', 'check'].includes(msg.mode)) {
        const ids = (msg.ids || []).filter((id) => recipes.some((r) => r.id === id));
        await chrome.storage.session.set({ pending: null });
        await addToBatch(ids);
        for (const id of ids) enqueue(id, msg.mode);
        return reply({ ok: true });
      }
      if (msg.type === 'forget') {
        const r = recipes.find((x) => x.id === msg.id);
        if (r && r.hosts.length) await chrome.permissions.remove({ origins: r.hosts }).catch(() => {});
        await chrome.storage.local.remove(`r:${msg.id}`);
        await updateBadge();
        return reply({ ok: true });
      }
      reply({ ok: false });
    } catch (e) {
      reply({ ok: false });
    }
  })();
  return true;
});
