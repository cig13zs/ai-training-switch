// A small stand-in for the chrome.* APIs the popup and worker use, for tests only.
function area(store, onChange, name) {
  return {
    async get(keys) {
      if (keys === null || keys === undefined) return { ...store };
      const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
      return Object.fromEntries(list.filter((k) => k in store).map((k) => [k, store[k]]));
    },
    async set(obj) {
      const changes = Object.fromEntries(Object.keys(obj).map((k) => [k, { oldValue: store[k], newValue: obj[k] }]));
      Object.assign(store, obj);
      onChange.forEach((f) => f(changes, name));
    },
    async remove(k) {
      const changes = { [k]: { oldValue: store[k] } };
      delete store[k];
      onChange.forEach((f) => f(changes, name));
    },
  };
}
function event() {
  const fns = [];
  return { addListener: (f) => fns.push(f), removeListener: (f) => fns.splice(fns.indexOf(f), 1), fire: (...a) => fns.forEach((f) => f(...a)), fns };
}
function fakeChrome({ granted = [], local = {}, session = {}, grant = true } = {}) {
  const log = [];
  const changed = [];
  const perms = new Set(granted);
  const c = {
    log, perms,
    storage: {
      local: area(local, changed, 'local'), session: area(session, changed, 'session'),
      onChanged: { addListener: (f) => changed.push(f) },
      _local: local, _session: session,
    },
    permissions: {
      async contains({ origins }) { return origins.every((o) => perms.has(o)); },
      async request({ origins }) { log.push(['request', origins, { ...session }]); if (grant) origins.forEach((o) => perms.add(o)); return grant; },
      async remove({ origins }) { origins.forEach((o) => perms.delete(o)); return true; },
      onAdded: event(),
    },
    runtime: { id: 'me', sendMessage: null, onMessage: event(), onInstalled: event(), onStartup: event(), getURL: (p) => p, getPlatformInfo: (f) => f && f({}) },
    action: { async setBadgeText(o) { log.push(['badge', o.text]); }, async setBadgeBackgroundColor() {} },
    alarms: { async get() { return undefined; }, async create(n, o) { log.push(['alarm', n, o]); }, async clear(n) { log.push(['clear', n]); return true; }, onAlarm: event() },
  };
  return c;
}
module.exports = { fakeChrome, event };
