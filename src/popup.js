const send = (msg) => chrome.runtime.sendMessage(msg);
const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  for (const [k, v] of Object.entries(props.attrs || {})) node.setAttribute(k, v);
  node.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
  return node;
}

const STAGE = {
  turning_off: 'Turning it off…',
  confirming: 'Reloading to check it stayed off…',
  checking: 'Checking…',
};
const LOOK = ['needs_change', 'not_found', 'ambiguous', 'failed', 'unconfirmed'];

let recipes = [];
let state = { results: {}, granted: {}, work: { running: null, waiting: [] }, batch: [], weekly: false, skip: new Set() };
const openRows = new Set();
const denied = new Set();
let lastSeen = null;

function ago(at) {
  const days = Math.floor((Date.now() - at) / 86400000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  return `${Math.floor(days / 7)} weeks ago`;
}

// What one site's row should say right now.
function view(r) {
  const res = state.results[r.id];
  const { running, waiting } = state.work;
  if (running && running.id === r.id) return { group: 'work', pill: ['Working', 'info', true], detail: STAGE[running.stage] || 'Working…' };
  if (waiting.includes(r.id)) return { group: 'work', pill: ['Waiting', 'quiet'], detail: 'Waiting for the site before it.' };
  if (denied.has(r.id)) return { group: 'new', pill: ['Not set up', 'quiet'], detail: 'No access given, so nothing changed.' };
  if (!res || res.status === 'no_access' || !state.granted[r.id]) {
    return { group: 'new', pill: ['Not set up', 'quiet'], detail: `Chrome will ask before it opens ${r.name}.` };
  }
  const when = ago(res.at);
  if (res.reason === 'did_not_stick') return { group: 'look', pill: ['On', 'bad'], detail: 'It switched back on after the page reloaded.' };
  switch (res.status) {
    case 'changed': return { group: 'off', pill: ['Off', 'ok'], detail: `Turned off and confirmed ${when}.` };
    case 'already': return { group: 'off', pill: ['Off', 'ok'], detail: `Off, checked ${when}.` };
    case 'needs_change': return { group: 'look', pill: ['On', 'bad'], detail: `Training was on when checked ${when}.` };
    case 'signed_out': return { group: 'signin', pill: ['Sign in', 'info'], detail: `You're signed out of ${r.name}. Sign in, then try again.` };
    case 'not_found': return { group: 'look', pill: ['Check it', 'warn'], detail: "Couldn't find the switch. The page may have changed." };
    case 'ambiguous': return { group: 'look', pill: ['Check it', 'warn'], detail: 'Found two possible switches, so it left both alone.' };
    default:
      if (res.reason === 'no_window') return { group: 'look', pill: ['Check it', 'warn'], detail: 'Open a normal Chrome window, then try again.' };
      return { group: 'look', pill: ["Check it", 'warn'], detail: "Couldn't confirm it. Open the settings page to look." };
  }
}

const ORDER = { look: 0, work: 1, signin: 2, new: 3, off: 4 };
const automatic = () => recipes.filter((r) => !r.manual);
// Sites the person uses. The ones they marked "I don't use this" sit apart and count for nothing.
const auto = () => automatic().filter((r) => !state.skip.has(r.id));

function summary() {
  const sites = auto();
  const views = sites.map(view);
  const { running } = state.work;
  if (running) return `Working on ${recipes.find((r) => r.id === running.id)?.name || 'a site'}`;
  const off = views.filter((v) => v.group === 'off').length;
  const look = views.filter((v) => v.group === 'look').length;
  const signin = views.filter((v) => v.group === 'signin').length;
  if (!sites.length) return 'Every site is marked Not using';
  if (!sites.some((r) => state.results[r.id] && state.granted[r.id])) return 'Not set up yet';
  if (off === sites.length) return `Off on all ${off} sites`;
  const parts = [`Off on ${off} of ${sites.length}`];
  if (look) parts.push(`${look} ${look === 1 ? 'needs' : 'need'} a look`);
  if (signin) parts.push(`${signin} signed out`);
  return parts.join(' · ');
}

// Ask Chrome for access and start the work. permissions.request must be the first
// awaited call after the click, so nothing before it is awaited.
function start(list, focusKey) {
  const ids = list.map((r) => r.id);
  const origins = [...new Set(list.flatMap((r) => r.hosts))];
  chrome.storage.session.set({ pending: { ids, at: Date.now() } });
  chrome.permissions.request({ origins }).then(async (granted) => {
    if (!granted) {
      chrome.storage.session.set({ pending: null });
      ids.filter((id) => !state.granted[id]).forEach((id) => denied.add(id));
      render(focusKey);
      return;
    }
    ids.forEach((id) => denied.delete(id));
    await send({ type: 'run', ids, mode: 'apply' });
    await refresh(focusKey);
  });
}

function hero() {
  const box = $('hero');
  box.replaceChildren();
  box.className = 'hero';
  const sites = auto();
  const { running, waiting } = state.work;
  if (running || waiting.length) {
    const batch = state.batch.length ? state.batch : [running?.id, ...waiting].filter(Boolean);
    const left = new Set([running?.id, ...waiting]);
    const done = batch.filter((id) => !left.has(id)).length;
    const total = Math.max(batch.length, done + left.size);
    const name = recipes.find((r) => r.id === running?.id)?.name || '';
    const bar = el('div', { className: 'bar', attrs: { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done, 'aria-label': 'Progress' } },
      el('span', { style: `width:${Math.round((done / total) * 100)}%` }));
    box.append(
      el('p', { className: 'now', attrs: { tabindex: '-1', 'data-key': 'now' }, textContent: `${done + 1} of ${total}${name ? ` · ${name}` : ''}` }),
      bar,
      el('p', { textContent: 'You can close this. It keeps going, and opens each page in a background tab for a few seconds.' }));
    return;
  }
  if (!sites.length) {
    box.className = 'hero compact';
    box.append(el('p', { textContent: "You've marked every site as one you don't use. Open one under Not using to bring it back." }));
    return;
  }
  const views = sites.map(view);
  const needs = views.some((v) => v.group !== 'off');
  if (needs) {
    const btn = el('button', { className: 'btn primary', textContent: 'Turn off everywhere', attrs: { 'data-key': 'all' } });
    btn.addEventListener('click', () => start(sites.filter((r) => view(r).group !== 'off'), 'all'));
    const fresh = !sites.some((r) => state.results[r.id]);
    box.append(btn, el('p', { textContent: fresh
      ? `Chrome will warn that this can read and change your data on these ${sites.length} sites. It only opens each one's AI setting in a background tab. If you're signed out of one, it leaves it alone. Don't use some? Mark them below first.`
      : 'Sites that are already off are left alone.' }));
  } else {
    box.className = 'hero compact';
    const btn = el('button', { className: 'btn ghost', textContent: 'Check again', attrs: { 'data-key': 'check' } });
    btn.addEventListener('click', async () => { await send({ type: 'run', ids: sites.map((r) => r.id), mode: 'check' }); refresh('check'); });
    box.append(el('p', { textContent: 'Training is off on every site here.' }), btn);
  }
}

function row(r, v) {
  const panelId = `p-${r.id}`;
  const open = openRows.has(r.id);
  const attrs = { 'aria-expanded': String(open), 'data-key': `row-${r.id}` };
  if (open) attrs['aria-controls'] = panelId;
  const btn = el('button', { className: 'row', attrs },
    el('span', { className: 'avatar', attrs: { 'aria-hidden': 'true' }, textContent: r.name[0] }),
    el('span', { className: 'name', textContent: r.name }),
    el('span', { className: `pill ${v.pill[1]}` }, v.pill[2] ? el('span', { className: 'spin', attrs: { 'aria-hidden': 'true' } }) : null, v.pill[0]),
    el('span', { className: 'chev', attrs: { 'aria-hidden': 'true' } }));
  btn.addEventListener('click', () => { open ? openRows.delete(r.id) : openRows.add(r.id); render(`row-${r.id}`); });
  const li = el('li', {}, btn);
  if (!open) return li;

  const panel = el('div', { className: 'panel', id: panelId });
  if (v.group === 'skip') {
    panel.append(el('p', { textContent: `Left out because you don't use ${r.name}. Nothing is checked or changed there.` }));
    const back = el('button', { className: 'btn ghost', textContent: 'I use this after all', attrs: { 'data-key': `go-${r.id}` } });
    back.addEventListener('click', () => setSkip(r.id, false));
    panel.append(el('div', { className: 'actions' }, back));
  } else if (r.manual) {
    panel.append(el('ol', {}, ...r.openSteps.map((s) => el('li', { textContent: s }))));
    if (r.note) panel.append(el('p', { textContent: r.note }));
    panel.append(el('div', { className: 'actions' },
      el('a', { className: 'btn ghost', href: r.settingsUrl, target: '_blank', rel: 'noopener', textContent: `Open ${r.name}`, attrs: { 'data-key': `open-${r.id}` } })));
  } else {
    panel.append(el('p', { textContent: v.detail }));
    if (r.note) panel.append(el('p', { textContent: r.note }));
    const actions = el('div', { className: 'actions' });
    if (v.group !== 'work') {
      const res = state.results[r.id];
      const label = v.group === 'off' ? 'Run again' : (v.pill[0] === 'On' || !res || !state.granted[r.id] ? 'Turn off' : 'Try again');
      const go = el('button', { className: 'btn ghost', textContent: label, attrs: { 'data-key': `go-${r.id}` } });
      go.addEventListener('click', () => start([r], `go-${r.id}`));
      actions.append(go);
    }
    actions.append(el('a', { className: 'btn link', href: r.settingsUrl, target: '_blank', rel: 'noopener', textContent: 'Open settings', attrs: { 'data-key': `open-${r.id}` } }));
    if (state.granted[r.id] && v.group !== 'work') {
      const forget = el('button', { className: 'btn link', textContent: 'Remove access', attrs: { 'data-key': `rm-${r.id}` } });
      forget.addEventListener('click', async () => { await send({ type: 'forget', id: r.id }); refresh(`row-${r.id}`); });
      actions.append(forget);
    }
    if (v.group !== 'work') {
      const skip = el('button', { className: 'btn link', textContent: "I don't use this", attrs: { 'data-key': `skip-${r.id}` } });
      skip.addEventListener('click', () => setSkip(r.id, true));
      actions.append(skip);
    }
    panel.append(actions);
  }
  li.append(panel);
  return li;
}

// "I don't use this" also gives back access and forgets the last result, so the site
// is out of the weekly check and the badge without any extra rule in the worker.
async function setSkip(id, on) {
  const name = recipes.find((r) => r.id === id)?.name || 'Site';
  // Where focus goes next: the row after this one, or this site's new row if it was the last.
  const ids = order.filter((x) => x !== id);
  const next = on ? (ids[order.indexOf(id)] || ids.at(-1)) : null;
  if (on) { openRows.delete(id); await send({ type: 'forget', id }); }
  // Its own key, read fresh, so a change to another setting meanwhile isn't overwritten.
  const { skip = [] } = await chrome.storage.local.get('skip');
  const list = new Set(skip);
  on ? list.add(id) : list.delete(id);
  await chrome.storage.local.set({ skip: [...list] });
  await refresh(next ? `row-${next}` : `row-${id}`);
  $('live').textContent = on ? `${name} moved to Not using.` : `${name} moved back to Your sites.`;
}

function announce() {
  const now = Object.fromEntries(auto().map((r) => [r.id, state.results[r.id]?.at]));
  if (lastSeen) {
    const done = auto().filter((r) => now[r.id] && now[r.id] !== lastSeen[r.id]);
    if (done.length) $('live').textContent = done.map((r) => `${r.name}: ${view(r).pill[0]}`).join('. ');
  }
  lastSeen = now;
}

let order = [];
function render(focusKey) {
  const key = focusKey || document.activeElement?.dataset?.key;
  $('summary').textContent = summary();
  hero();
  const busy = state.work.running || state.work.waiting.length;
  let list = auto().map((r) => [r, view(r)]);
  // Rows don't jump around under the pointer while work is running.
  if (busy && order.length) list.sort((a, b) => order.indexOf(a[0].id) - order.indexOf(b[0].id));
  else list.sort((a, b) => ORDER[a[1].group] - ORDER[b[1].group]);
  order = list.map(([r]) => r.id);
  $('sites').replaceChildren(...list.map(([r, v]) => row(r, v)));
  const skipped = automatic().filter((r) => state.skip.has(r.id));
  $('skipped').replaceChildren(...skipped.map((r) => row(r, { group: 'skip', pill: ['Not using', 'quiet'] })));
  $('skipHead').hidden = !skipped.length;
  $('sitesHead').hidden = !list.length;
  $('manual').replaceChildren(...recipes.filter((r) => r.manual).map((r) => row(r, { pill: ['Steps', 'quiet'] })));
  $('weekly').checked = state.weekly;
  announce();
  if (key) {
    // If the pressed button is gone because work started, move to the progress line.
    const target = document.querySelector(`[data-key="${key}"]`) || document.querySelector('[data-key="now"]');
    target?.focus();
  }
}

let seq = 0;
async function refresh(focusKey) {
  const mine = ++seq;
  const local = await chrome.storage.local.get(null);
  const session = await chrome.storage.session.get(['work', 'batch']);
  const results = {};
  for (const [k, v] of Object.entries(local)) if (k.startsWith('r:')) results[k.slice(2)] = v;
  const granted = {};
  await Promise.all(automatic().map(async (r) => { granted[r.id] = await chrome.permissions.contains({ origins: r.hosts }); }));
  if (mine !== seq) return; // a newer refresh is on its way
  state = {
    results, granted,
    work: session.work || { running: null, waiting: [] },
    batch: session.batch || [],
    weekly: local.settings?.weekly === true,
    skip: new Set(Array.isArray(local.skip) ? local.skip : []),
  };
  render(focusKey);
}

$('weekly').addEventListener('change', async (e) => {
  const { settings = {} } = await chrome.storage.local.get('settings');
  // Counting starts now, so the first check is a week away.
  await chrome.storage.local.set({ settings: { ...settings, weekly: e.target.checked }, lastWeekly: Date.now() });
});

const WATCH = (k) => k.startsWith('r:') || ['work', 'batch', 'settings', 'skip'].includes(k);
(async () => {
  const reply = await send({ type: 'recipes' }).catch(() => null);
  if (!Array.isArray(reply)) {
    $('summary').textContent = "Couldn't load the site list. Close this and open it again.";
    return;
  }
  recipes = reply;
  await refresh();
  chrome.storage.onChanged.addListener((changes) => {
    if (Object.keys(changes).some(WATCH)) refresh();
  });
})();
