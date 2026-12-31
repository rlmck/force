// Settings (localStorage) and records (IndexedDB).
import { APP_VERSION, CF_DEFAULTS, rehabOptions, warmupOptions, strengthOptions, arcOptions } from './core.js';

const DEFAULTS = {
  units: 'kg',
  pullThreshold: 5,
  endReps: CF_DEFAULTS.endReps,
  correction: CF_DEFAULTS.correction,
  metric: CF_DEFAULTS.metric,
  sound: true,
  vibration: true,
  simulator: false, // developer only: open the app with ?sim=1 (on) or ?sim=0 (off)
  setupSeen: false,
  rehabInfoHidden: false, // "Don't show this next time" on the rehab info page
  rehab: {}, // overrides for the Inferred values in REHAB_DEFAULTS
  strengthInfoHidden: false, // "Don't show this next time" on the max strength info page
  strength: {}, // overrides for STRENGTH_INFERRED
  warmupGrip: 'half', // key of WARMUP_GRIPS
  warmup: {}, // overrides for WARMUP_INFERRED (pull and rest length)
  hands: {}, // what each hand does on Train: { L, R } (handsSetup in core.js)
  arc: {}, // last used ARC setup (arcOptions)
  arcBlock: null, // ARC training block: { id, startDate, weeks, base, step, done, on } (arcBlockAt)
};
const KEY = 'force.settings';

export const settings = (() => {
  let data = { ...DEFAULTS };
  try { Object.assign(data, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
  const listeners = new Set();
  return {
    get: (k) => data[k],
    all: () => ({ ...data }),
    set(k, v) {
      data[k] = v;
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
      listeners.forEach((fn) => fn(k, v));
    },
    onChange: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
    analysisOptions: () => ({ endReps: data.endReps, correction: data.correction, metric: data.metric }),
    rehabOptions: () => rehabOptions(data.rehab || {}),
    setRehab(k, v) {
      this.set('rehab', { ...(data.rehab || {}), [k]: v });
    },
    strengthOptions: () => strengthOptions(data.strength || {}),
    setStrength(k, v) {
      this.set('strength', { ...(data.strength || {}), [k]: v });
    },
    setHand(hand, change) {
      this.set('hands', { ...(data.hands || {}), [hand]: { ...(data.hands?.[hand] || {}), ...change } });
    },
    arcOptions: () => arcOptions(data.arc || {}),
    setArc(k, v) {
      this.set('arc', { ...(data.arc || {}), [k]: v });
    },
    warmupOptions: () => warmupOptions(data.warmup || {}),
    setWarmup(k, v) {
      this.set('warmup', { ...(data.warmup || {}), [k]: v });
    },
  };
})();

// ---- IndexedDB ---------------------------------------------------------------------------------
let dbp;
function open() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('force', 1);
    req.onupgradeneeded = () => {
      const s = req.result.createObjectStore('records', { keyPath: 'id' });
      s.createIndex('createdAt', 'createdAt');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('records', mode);
    const out = fn(t.objectStore('records'));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
export const db = {
  put: (rec) => tx('readwrite', (s) => s.put({ ...rec, appVersion: APP_VERSION, updatedAt: Date.now() })),
  get: (id) => tx('readonly', (s) => s.get(id)),
  all: async () => (await tx('readonly', (s) => s.getAll())).sort((a, b) => b.createdAt - a.createdAt),
  delete: (id) => tx('readwrite', (s) => s.delete(id)),
};

export const newId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export function recentNames(records) {
  const names = [];
  for (const r of records) {
    const list = r.type === 'pulls' ? (r.pulls || []).map((p) => p.name) : [r.meta?.name];
    for (const n of list) if (n && !names.includes(n)) names.push(n);
  }
  return names.slice(0, 20);
}
