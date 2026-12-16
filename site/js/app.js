import { APP_VERSION } from './core.js';
import { source, detectSupport } from './source.js';
import { settings, db } from './store.js';
import { h, icon, toast, sheet } from './ui.js';
import { mountPull } from './screens/pull.js';
import { mountWarmup, warmupRunning } from './screens/warmup.js';
import { mountCF, cfRunning, recoverInterrupted } from './screens/cf.js';
import { mountRehab, mountRehabSession, rehabRunning, recoverRehab } from './screens/rehab.js';
import { mountHistory, mountResult, mountSession } from './screens/history.js';
import { mountSettings, mountDebug, mountSetup } from './screens/settings.js';
import { mountTrain } from './screens/train.js';
import { mountStrength, mountStrengthSession, strengthRunning, recoverStrength } from './screens/strength.js';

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
    label = `No signal ${Math.floor(s.since)} s`;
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
    location.hash = '#debug';
    return;
  }
  if (!support.ok) {
    location.hash = '#setup';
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
  if (current === location.hash && cleanup) return;
  current = location.hash;
  cleanup?.();
  cleanup = null;
  main.replaceChildren();
  main.scrollTop = 0;
  window.scrollTo(0, 0);
  const tab = { warmup: 'train', cf: 'train', rehab: 'train', strength: 'train', result: 'history', session: 'history', 'rehab-session': 'history', 'strength-session': 'history', debug: 'settings', setup: 'settings' }[name] || name;
  tabbar.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab));
  const screens = { train: mountTrain, warmup: mountWarmup, pull: mountPull, cf: mountCF, rehab: mountRehab, 'rehab-session': mountRehabSession, strength: mountStrength, 'strength-session': mountStrengthSession, history: mountHistory, settings: mountSettings, result: mountResult, session: mountSession, debug: mountDebug, setup: mountSetup };
  const mount = screens[name] || mountPull;
  const view = h('section', { class: `screen screen-${name}` });
  main.append(view);
  cleanup = mount(view, arg) || null;
}
window.addEventListener('hashchange', route);

// ---- boot --------------------------------------------------------------------------------------
async function boot() {
  document.documentElement.dataset.version = APP_VERSION;
  // Developer switch for the simulator (no longer in Settings): ?sim=1 turns it on, ?sim=0 off. It persists.
  const simParam = new URLSearchParams(location.search).get('sim');
  if (simParam != null) {
    settings.set('simulator', simParam !== '0');
    history.replaceState(null, '', location.pathname + location.hash);
  }
  if (settings.get('simulator')) source.startSim();
  else if (support.ok) source.resume();

  if (!support.ok && !settings.get('simulator') && !settings.get('setupSeen')) location.hash = '#setup';
  route();
  renderChip();
  await recoverInterrupted();
  await recoverRehab();
  await recoverStrength();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}
boot();

// Expose for debugging in the console.
window.force = { source, settings, db };
