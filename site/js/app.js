import { APP_VERSION } from './core.js';
import { source, detectSupport } from './source.js';
import { settings, db } from './store.js';
import { h, icon, toast, sheet, nav, backHook } from './ui.js';
import { mountPull } from './screens/pull.js';
import { mountWarmup, warmupRunning } from './screens/warmup.js';
import { mountCF, cfRunning, recoverInterrupted } from './screens/cf.js';
import { mountRehab, mountRehabSession, rehabRunning, recoverRehab } from './screens/rehab.js';
import { mountHistory, mountResult, mountSession } from './screens/history.js';
import { mountSettings, mountDebug, mountSetup } from './screens/settings.js';
import { mountTrain, mountPlans } from './screens/train.js';
import { mountStrength, mountStrengthSession, strengthRunning, recoverStrength } from './screens/strength.js';
import { mountArc, mountArcSession, arcRunning, recoverArc } from './screens/arc.js';

const main = document.getElementById('main');
const tabbar = document.getElementById('tabbar');
const topbar = document.getElementById('topbar');
export const support = detectSupport();

// ---- top bar: wordmark + scale chip ------------------------------------------------------------
const chip = h('button', { class: 'chip', type: 'button', onclick: () => connectScale() });
const simBadge = h('span', { class: 'sim-badge', hidden: true }, 'Simulated');
topbar.append(h('a', { class: 'wordmark', href: '#pull', 'aria-label': 'Force home' }, h('span', { class: 'wm-mark' }), 'Force'), h('div', { class: 'top-right' }, simBadge, chip));

function renderChip() {
  const s = source.signal();
  simBadge.hidden = source.mode !== 'sim';
  let cls = 'chip';
  let label;
  if (source.mode === 'none') {
    cls += source.status === 'picking' ? ' busy' : ' connect';
    label = source.status === 'picking' ? 'Connecting…' : 'Connect scale';
  } else if (s.state === 'waiting') {
    cls += ' busy';
    label = 'Waiting for scale';
  } else if (s.state === 'live') {
    cls += ' live';
    label = `${source.stats(5).rate.toFixed(1)} Hz`;
  } else if (s.state === 'stale') {
    cls += ' stale';
    label = `${s.since.toFixed(1)} s`;
  } else {
    cls += ' lost';
    label = s.off ? 'Scale off: turn it on' : `No signal ${Math.floor(s.since)} s`;
  }
  chip.className = cls;
  chip.replaceChildren(h('span', { class: 'dot' }), label);
}
setInterval(renderChip, 250);
source.addEventListener('status', renderChip);

export async function connectScale({ acceptAll = false } = {}) {
  if (source.mode === 'sim') {
    const v = await sheet({ title: 'Simulator is on', body: 'Readings are simulated. Turn the simulator off to use the real scale.', buttons: [{ label: 'Turn it off', value: 'off', kind: 'primary' }, { label: 'Close', value: null }] });
    if (v === 'off') {
      settings.set('simulator', false);
      source.stopSim();
      toast('Simulator off');
    }
    return;
  }
  if (source.mode === 'ble' && !acceptAll) {
    nav('#debug');
    return;
  }
  if (!support.ok) {
    nav('#setup');
    return;
  }
  try {
    await source.connect({ acceptAll });
    toast('Listening to the scale');
  } catch (err) {
    if (err.name === 'NotFoundError') toast('No scale chosen. Wake the scale and try again.', 3200);
    else toast(err.message || 'Could not start scanning', 3600);
  }
}

// ---- screen wake lock while a source is active ------------------------------------------------
let wakeLock = null;
async function keepAwake() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || source.mode === 'none') return;
  if (wakeLock && !wakeLock.released) return;
  try { wakeLock = await navigator.wakeLock.request('screen'); } catch {}
}
source.addEventListener('status', keepAwake);
document.addEventListener('visibilitychange', keepAwake);
export { keepAwake };

// ---- router ------------------------------------------------------------------------------------
// Four tabs. Pull is the everyday screen; the guided modes (warm-up, CF test, rehab) live under Train.
const TABS = [
  { id: 'pull', label: 'Pull', icon: 'pull' },
  { id: 'train', label: 'Train', icon: 'train' },
  { id: 'history', label: 'History', icon: 'history' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];
tabbar.append(...TABS.map((t) => h('a', { href: `#${t.id}`, class: 'tab', 'data-tab': t.id }, icon(t.icon, 24), h('span', {}, t.label))));

let cleanup = null;
let current = null;
function route() {
  const [name, arg] = (location.hash.slice(1) || 'pull').split('/');
  if (cfRunning() && name !== 'cf') {
    // Never leave a running test via back button or tab.
    history.replaceState(null, '', '#cf');
    toast('Test running. Hold Abort to stop it.');
    return;
  }
  if (warmupRunning() && name !== 'warmup') {
    history.replaceState(null, '', '#warmup');
    toast('Warm-up running. Hold Stop to end it.');
    return;
  }
  if (rehabRunning() && !(name === 'rehab' && arg === 'run')) {
    history.replaceState(null, '', '#rehab/run');
    toast('Rehab session running. Finish it, or hold Abort to stop.');
    return;
  }
  if (strengthRunning() && !(name === 'strength' && arg === 'run')) {
    history.replaceState(null, '', '#strength/run');
    toast('Strength session running. Finish it, or hold Stop to end the set.');
    return;
  }
  if (arcRunning() && name !== 'arc') {
    history.replaceState(null, '', '#arc');
    toast('ARC session running. Pause it to finish.');
    return;
  }
  if (current === location.hash) return;
  current = location.hash;
  cleanup?.();
  cleanup = null;
  backHook.fn = null;
  main.replaceChildren();
  main.scrollTop = 0;
  window.scrollTo(0, 0);
  const tab = { plans: 'train', warmup: 'train', cf: 'train', arc: 'train', rehab: 'train', strength: 'train', result: 'history', session: 'history', 'rehab-session': 'history', 'arc-session': 'history', 'strength-session': 'history', debug: 'settings', setup: 'settings' }[name] || name;
  tabbar.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
  const screens = { train: mountTrain, plans: mountPlans, warmup: mountWarmup, pull: mountPull, cf: mountCF, arc: mountArc, 'arc-session': mountArcSession, rehab: mountRehab, 'rehab-session': mountRehabSession, strength: mountStrength, 'strength-session': mountStrengthSession, history: mountHistory, settings: mountSettings, result: mountResult, session: mountSession, debug: mountDebug, setup: mountSetup };
  const mount = screens[name] || mountPull;
  const view = h('section', { class: `screen screen-${name}` });
  main.append(view);
  cleanup = mount(view, arg) || null;
}
window.addEventListener('hashchange', route);

// ---- back button: up a level ---------------------------------------------------------------------
// The history stack is kept at [base, screen]: in-app moves replace the screen entry (nav() in ui.js, and tab and
// link clicks below). Android back pops to base; we put the screen entry back and go to its parent instead.
// On Pull (the top) back leaves the app.
const PARENT = { train: '#pull', history: '#pull', settings: '#pull', plans: '#train', warmup: '#train', cf: '#train', arc: '#train', rehab: '#plans', strength: '#plans', result: '#history', session: '#history', 'rehab-session': '#history', 'arc-session': '#history', 'strength-session': '#history', debug: '#settings', setup: '#settings' };
function parentOf(hash) {
  const [name, arg] = (hash || '#pull').slice(1).split('/');
  if ((name === 'rehab' || name === 'strength') && arg) return `#${name}`; // block page, new block, finished run → mode home
  return PARENT[name] || null;
}
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('a[href^="#"]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  nav(a.getAttribute('href'));
});
window.addEventListener('popstate', (e) => {
  if (!e.state?.base) return;
  const here = current || '#pull';
  const up = parentOf(here);
  if (!up && !backHook.fn) {
    history.back(); // top level: leave the app
    return;
  }
  history.pushState({ top: 1 }, '', here);
  if (backHook.fn?.()) return;
  if (up) nav(up);
});

// ---- new versions ------------------------------------------------------------------------------
// An installed app can sit in memory for days, so look for a new version on every return and every few minutes.
// The new service worker caches the whole release before it takes over; then we reload so every file is from it.
// Never during a session, and with the scale connected we ask first, because a reload drops the connection.
function keepFresh() {
  const sw = navigator.serviceWorker;
  const hadOne = !!sw.controller; // the first install is not an update
  let ready = false;
  let asked = false;
  const busy = () => cfRunning() || warmupRunning() || rehabRunning() || strengthRunning() || arcRunning();
  const apply = async () => {
    if (!ready || busy()) return;
    if (source.mode === 'ble') {
      if (asked) return;
      asked = true;
      const go = await sheet({ title: 'New version ready', body: 'Load it now? The scale reconnects afterwards.', buttons: [{ label: 'Later', value: false }, { label: 'Load it', value: true, kind: 'primary' }] });
      if (!go || busy()) return;
    }
    location.reload();
  };
  sw.addEventListener('controllerchange', () => {
    if (!hadOne) return;
    ready = true;
    apply();
  });
  sw.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      if (ready) apply();
      else if (!busy()) reg.update().catch(() => {});
    };
    document.addEventListener('visibilitychange', () => { asked = false; look(); });
    setInterval(look, 120000);
  }).catch(() => {});
}

// ---- boot --------------------------------------------------------------------------------------
async function boot() {
  document.documentElement.dataset.version = APP_VERSION;
  // Developer switch for the simulator (no longer in Settings): ?sim=1 turns it on, ?sim=0 off. It persists.
  const simParam = new URLSearchParams(location.search).get('sim');
  if (simParam != null) {
    settings.set('simulator', simParam !== '0');
    history.replaceState(null, '', location.pathname + location.hash);
  }
  // [base, screen] history stack for the back button (see above).
  if (!history.state?.top) {
    const start = location.hash || '#pull';
    history.replaceState({ base: 1 }, '', '#pull');
    history.pushState({ top: 1 }, '', start);
  }
  if (settings.get('simulator')) source.startSim();
  else if (support.ok) source.resume();

  if (!support.ok && !settings.get('simulator') && !settings.get('setupSeen')) nav('#setup');
  route();
  renderChip();
  await recoverInterrupted();
  await recoverRehab();
  await recoverStrength();
  await recoverArc();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    keepFresh();
  }
}
boot();

// Expose for debugging in the console.
window.force = { source, settings, db };
