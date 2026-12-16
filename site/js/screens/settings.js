import { APP_VERSION, WHC06, CF_DEFAULTS, REHAB_DEFAULTS, REHAB_INFERRED, STRENGTH_DEFAULTS, STRENGTH_INFERRED, WARMUP_DEFAULTS, WARMUP_INFERRED } from '../core.js';
import { source, detectSupport, now } from '../source.js';
import { settings } from '../store.js';
import { h, icon, segmented, stepper, toggle, toast, shareFile, force, unit, info } from '../ui.js';
import { connectScale } from '../app.js';

const row = (label, control, sub) => h('div', { class: 'set-row' }, h('div', { class: 'set-text' }, h('div', { class: 'set-label' }, label), sub ? h('div', { class: 'set-sub' }, sub) : null), control);
// Collapsible groups. Only General starts open; the open set lasts for the visit so "Restore defaults" re-renders keep it.
const openGroups = new Set(['general']);
const group = (id, title, summary, ...rows) => {
  const el = h('details', { class: 'set-group', open: openGroups.has(id) },
    h('summary', {}, h('span', { class: 'set-group-title' }, h('b', {}, title), h('small', {}, summary)), icon('chevron', 20)),
    h('div', { class: 'set-group-body' }, ...rows));
  el.addEventListener('toggle', () => (el.open ? openGroups.add(id) : openGroups.delete(id)));
  return el;
};
const linkRow = (label, href, sub) => h('a', { class: 'set-row link', href }, h('div', { class: 'set-text' }, h('div', { class: 'set-label' }, label), sub ? h('div', { class: 'set-sub' }, sub) : null), icon('chevron', 20));

export function mountSettings(view) {
  const set = (k) => (v) => settings.set(k, v);
  const refresh = (msg) => { view.replaceChildren(); mountSettings(view); toast(msg); };
  view.append(
    h('header', { class: 'screen-head' }, h('h1', {}, 'Settings')),
    group('general', 'General', 'Units, sounds, vibration',
      row('Units', segmented([{ label: 'kg', value: 'kg' }, { label: 'newtons', value: 'N' }], settings.get('units'), set('units'))),
      row('Sounds', toggle(settings.get('sound'), set('sound'), 'Sounds'), 'Beeps for pull and rest.'),
      row('Vibration', toggle(settings.get('vibration'), set('vibration'), 'Vibration'), navigator.vibrate ? null : 'Not supported on this device')),
    warmupGroup(refresh),
    group('pull', 'Pull', 'When a pull is logged',
      row('Pull threshold', stepper(settings.get('pullThreshold'), { min: 2, max: 40, step: 1, format: (v) => `${v} kg` }, set('pullThreshold')), 'A pull is logged when force passes this and drops back near zero.')),
    group('cf', 'Critical force', 'How CF is worked out',
      row('End reps averaged', stepper(settings.get('endReps'), { min: 3, max: 12, step: 1, format: (v) => `last ${v}` }, set('endReps')), `Giles et al. (2021) use the last ${CF_DEFAULTS.endReps} (the final minute). Baláš et al. (2024) use the last 3.`),
      row('Force per contraction', segmented([{ label: 'Mean', value: 'mean' }, { label: 'Peak', value: 'peak' }], settings.get('metric'), set('metric')), 'Both papers use mean force. Peak reads higher.'),
      row('Correction factor', stepper(settings.get('correction'), { min: 50, max: 100, step: 5, format: (v) => `${v} %` }, set('correction')), 'CF = this % of end-test force. 100 % is the published test definition.'),
      h('button', { class: 'link-btn', onclick: () => { settings.set('endReps', CF_DEFAULTS.endReps); settings.set('metric', CF_DEFAULTS.metric); settings.set('correction', CF_DEFAULTS.correction); refresh('CF defaults restored'); } }, 'Restore research defaults')),
    strengthGroup(refresh),
    rehabGroup(refresh),
    group('scale', 'Scale', 'Connect, browser check, debug',
      h('div', { class: 'set-actions' },
        h('button', { class: 'btn ghost', onclick: () => connectScale({ acceptAll: false }) }, icon('bt', 18), 'Connect scale'),
        h('button', { class: 'btn ghost', onclick: () => connectScale({ acceptAll: true }) }, 'Pick from all devices')),
      linkRow('Setup and browser check', '#setup', 'Enable advertisement scanning in Chrome'),
      linkRow('Debug', '#debug', 'Raw adverts, packet rate, jitter, packet log')),
    h('p', { class: 'about' }, `Force ${APP_VERSION}. Data stays on this phone. Reads the Weiheng WH-C06 from its Bluetooth advertisements (company ID 0x${WHC06.companyId.toString(16).padStart(4, '0')}).`),
  );
}

// ---- Warm-up (WARMUP_INFERRED) -------------------------------------------------------------------
function warmupGroup(refresh) {
  const o = settings.warmupOptions();
  return group('warmup', 'Warm-up', 'Pull and rest length',
    row('Pull length', stepper(o.work, { ...WARMUP_INFERRED.work, format: (v) => `${v} s` }, (v) => settings.setWarmup('work', v)), 'Short pulls, loaded smoothly.'),
    row('Rest between pulls', stepper(o.rest, { ...WARMUP_INFERRED.rest, format: (v) => `${v} s` }, (v) => settings.setWarmup('rest', v)), null),
    h('button', { class: 'link-btn', onclick: () => { settings.set('warmup', {}); refresh('Warm-up defaults restored'); } }, `Restore warm-up defaults (${WARMUP_DEFAULTS.work} s on, ${WARMUP_DEFAULTS.rest} s rest)`));
}

// ---- Rehab (the Inferred values in REHAB_DEFAULTS) ----------------------------------------------
const REHAB_ROWS = [
  ['step', 'Raise per session', (v) => `${v} kg`, `When every rep hit the band and pain stayed low. The book's training step is 2.5 kg (p. 115); rehab uses vastly reduced loads (p. 180).`],
  ['healthyMaxPct', 'Start, % of uninjured max', (v) => `${v} %`, 'Starting target when no pre-injury baseline is entered. The book only says "extremely low load" (p. 182).'],
  ['warmupPct', 'Warm-up set load', (v) => `${v} %`, "Of today's target, 1 set × 3 reps (first grip is a warm-up, p. 118)."],
  ['warmupRest', 'Rest after warm-up', (v) => `${v} s`, null],
  ['bandPct', 'Target band', (v) => `± ${v} %`, 'Shown on the gauge during reps.'],
  ['hitPct', 'Rep counts as hit', (v) => `${v} % in band`, 'Share of the 10 s pull spent inside the band.'],
  ['overshootPct', 'Overshoot warning', (v) => `+${v} %`, 'Load slowly, no jerky moves (p. 115). A tone plays above this.'],
  ['painRaiseMax', 'Raise only if pain ≤', (v) => `${v} / 10`, 'Mild discomfort just past comfort is the aim (p. 182).'],
  ['painDropMin', 'Drop a step if pain ≥', (v) => `${v} / 10`, 'Sharp pain always drops a step and ends the session (p. 176).'],
];
function rehabGroup(refresh) {
  const o = settings.rehabOptions();
  return group('rehab', 'Rehab', 'Info page, targets, band, pain rules',
    row('Info page before each session', toggle(!settings.get('rehabInfoHidden'), (v) => settings.set('rehabInfoHidden', !v), 'Info page before each session'), 'Safety, warm-up and cool-down on one page. Always under the ⓘ button.'),
    h('p', { class: 'set-sub wide' }, 'These are judgement calls, not numbers from the book. Each session saves the values it used.'),
    REHAB_ROWS.map(([k, label, format, sub]) => row(label, stepper(o[k], { ...REHAB_INFERRED[k], format }, (v) => settings.setRehab(k, v)), sub)),
    h('button', { class: 'link-btn', onclick: () => { settings.set('rehab', {}); refresh('Rehab defaults restored'); } },
      `Restore rehab defaults (+${REHAB_DEFAULTS.step} kg, ±${REHAB_DEFAULTS.bandPct} %, +${REHAB_DEFAULTS.overshootPct} %)`));
}

// ---- Max strength (STRENGTH_INFERRED) -----------------------------------------------------------
const STRENGTH_ROWS = [
  ['handStep', 'Step between sets, one hand', (v) => `${v} kg`, "The book's step is 4.5 kg for two hands (p. 115). Both-hands blocks always use 4.5 kg."],
  ['handRaise', 'Raise per session, one hand', (v) => `${v} kg`, "When every rep of a grip was done. The book's is 2.5 kg for two hands (p. 115)."],
  ['startPct', 'First baseline, % of Pull max', (v) => `${v} %`, 'Suggested on the new block form. The book: set it by trial and error, start too light (p. 115).'],
  ['tolPct', 'At target from', (v) => `− ${v} %`, 'Pulling over the target is fine.'],
  ['hitPct', 'Rep counts as done', (v) => `${v} %`, 'Share of the pull spent at or above target.'],
  ['dropPct', 'Drop if fewer reps done than', (v) => `${v} %`, 'Of the planned reps on a grip. Otherwise the target repeats.'],
  ['switchRest', 'Shortest left-right rest', (v) => `${v} s`, 'Each hand still gets about 3 min between its own sets (p. 148).'],
];
function strengthGroup(refresh) {
  const o = settings.strengthOptions();
  return group('strength', 'Max strength', 'Info page, steps, when a rep counts',
    row('Info page before each session', toggle(!settings.get('strengthInfoHidden'), (v) => settings.set('strengthInfoHidden', !v), 'Info page before each session'), 'Warm-up, effort and safety on one page. Always under the ⓘ button.'),
    h('p', { class: 'set-sub wide' }, 'These are judgement calls, not numbers from the book. Each session saves the values it used.'),
    STRENGTH_ROWS.map(([k, label, format, sub]) => row(label, stepper(o[k], { ...STRENGTH_INFERRED[k], format }, (v) => settings.setStrength(k, v)), sub)),
    h('button', { class: 'link-btn', onclick: () => { settings.set('strength', {}); refresh('Strength defaults restored'); } },
      `Restore strength defaults (+${STRENGTH_DEFAULTS.handStep} kg steps, ${STRENGTH_DEFAULTS.hitPct} % at target)`));
}

// ---- Debug -------------------------------------------------------------------------------------
export function mountDebug(view) {
  const hex = h('code', { class: 'hex' });
  const grid = h('div', { class: 'dbg-grid' });
  const spark = h('canvas', { class: 'chart small' });
  view.append(
    h('header', { class: 'screen-head' }, h('a', { class: 'back-btn', href: '#settings' }, '‹ Settings'), h('h1', {}, 'Debug')),
    h('h2', { class: 'chart-title' }, 'Last advert (manufacturer data)'), hex,
    grid,
    h('h2', { class: 'chart-title' }, 'Packet intervals, last 60 s'), spark,
    h('div', { class: 'export-bar' },
      h('button', { class: 'btn ghost', onclick: () => {
        const lines = ['t_ms,interval_ms,hex,kg,stable,unit'];
        let prev = null;
        for (const [t, hx, kg, st, u] of source.log) {
          lines.push(`${(t * 1000).toFixed(1)},${prev == null ? '' : ((t - prev) * 1000).toFixed(1)},${hx},${kg},${st ?? ''},${u}`);
          prev = t;
        }
        shareFile(`force-packets-${Date.now()}.csv`, lines.join('\n') + '\n', 'text/csv');
      } }, icon('share', 18), 'Export packet log'),
      h('button', { class: 'btn ghost', onclick: () => { source.clearLog(); toast('Log cleared'); } }, 'Clear log'),
      h('button', { class: 'btn ghost', onclick: () => { source.zero(); toast('Zeroed'); } }, 'Zero')),
  );
  const kv = (k, v) => h('div', { class: 'kv' }, h('span', {}, k), h('b', {}, v));
  let raf;
  let lastDraw = 0;
  const frame = (ts) => {
    const L = source.last;
    const st = source.stats(10);
    hex.textContent = L ? L.hex : 'No packets yet';
    const p = L?.parsed;
    grid.replaceChildren(
      kv('Source', source.mode === 'sim' ? 'Simulator' : source.mode === 'ble' ? `Bluetooth${source.device?.name ? ` (${source.device.name})` : ''}` : 'Not connected'),
      kv('Raw value', p ? `${p.raw} → ${p.value.toFixed(2)} ${p.unit}` : '—'),
      kv('Parsed', p ? `${p.kg.toFixed(2)} kg` : '—'),
      kv('After zero', L ? `${force(L.f)} ${unit()}` : '—'),
      kv('Stable flag', p?.stable ?? '—'),
      kv('Unit code', p?.unitCode ?? '—'),
      kv('Packet rate (10 s)', st.count > 1 ? `${st.rate.toFixed(2)} Hz` : '—'),
      kv('Mean interval', st.meanInterval ? `${(st.meanInterval * 1000).toFixed(0)} ms` : '—'),
      kv('Jitter (SD)', st.jitter != null ? `${(st.jitter * 1000).toFixed(0)} ms` : '—'),
      kv('Longest gap (10 s)', st.count > 1 ? `${st.maxGap.toFixed(2)} s` : '—'),
      kv('Since last packet', source.times.length ? `${(now() - source.times[source.times.length - 1]).toFixed(2)} s` : '—'),
      kv('Packets / repeats', `${source.packets} / ${source.duplicates}${source.packets ? ` (${Math.round((source.duplicates / source.packets) * 100)} %)` : ''}`),
      kv('Tare offset', `${source.tare.toFixed(2)} kg`),
      kv('Scan restarts', source.restarts),
      kv('Last error', source.lastError || 'none'),
    );
    if (ts - lastDraw > 500) {
      lastDraw = ts;
      drawIntervals(spark, source.times);
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

function drawIntervals(canvas, times) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 320;
  const hh = 110;
  canvas.width = w * dpr;
  canvas.height = hh * dpr;
  canvas.style.height = `${hh}px`;
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const t1 = now();
  const t0 = t1 - 60;
  const maxMs = 1000;
  g.strokeStyle = 'rgba(255,255,255,0.08)';
  for (const ms of [250, 500, 750, 1000]) {
    const y = hh - (ms / maxMs) * (hh - 8);
    g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
  }
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--glacier');
  for (let i = 1; i < times.length; i++) {
    if (times[i] < t0) continue;
    const iv = (times[i] - times[i - 1]) * 1000;
    const x = ((times[i] - t0) / 60) * w;
    const y = hh - (Math.min(iv, maxMs) / maxMs) * (hh - 8);
    g.fillRect(x - 1, y - 1, 2.5, 2.5);
  }
  g.fillStyle = 'rgba(255,255,255,0.45)';
  g.font = '10px sans-serif';
  g.fillText('1 s', 4, 14);
  g.fillText('0.5 s', 4, hh - (500 / maxMs) * (hh - 8) - 3);
}

// ---- Setup / browser check ---------------------------------------------------------------------
export function mountSetup(view) {
  settings.set('setupSeen', true);
  const render = () => {
    const s = detectSupport();
    const check = (ok, label, sub) => h('li', { class: ok ? 'ok' : 'no' }, h('span', { class: 'mark' }, ok ? '✓' : '✕'), h('div', {}, h('b', {}, label), sub ? h('p', {}, sub) : null));
    const FLAG = 'chrome://flags/#enable-experimental-web-platform-features';
    const copy = async () => {
      try { await navigator.clipboard.writeText(FLAG); toast('Copied. Paste it into the address bar.'); } catch { toast('Long-press the address to copy it'); }
    };
    const steps = h('ol', { class: 'steps' },
      h('li', {}, h('b', {}, 'Copy this address'), h('div', { class: 'flag-box' }, h('code', {}, FLAG), h('button', { class: 'btn small', onclick: copy }, 'Copy'))),
      h('li', {}, h('b', {}, 'Open a new Chrome tab and paste it into the address bar.'), h('p', {}, 'Chrome blocks links to chrome:// pages, so it has to be typed or pasted.')),
      h('li', {}, h('b', {}, 'Set “Experimental Web Platform features” to Enabled.'), h('p', {}, 'It is highlighted at the top of the list.')),
      h('li', {}, h('b', {}, 'Tap Relaunch at the bottom of the screen.'), h('p', {}, 'Chrome restarts. Your tabs come back.')),
      h('li', {}, h('b', {}, 'Come back to Force and tap Check again.'), h('p', {}, 'Also make sure Bluetooth is on, and allow Nearby devices (or Location on older Android) for Chrome when asked.')));

    let hero;
    if (s.iOS) {
      hero = h('div', { class: 'setup-hero' }, h('h1', {}, 'Android Chrome required'), h('p', { class: 'lede' }, "iPhone and iPad browsers don't support Web Bluetooth, so Force can't hear the scale here. Open this page in Chrome on an Android phone."));
    } else if (s.ok) {
      hero = h('div', { class: 'setup-hero' }, h('h1', {}, 'Ready to connect'), h('p', { class: 'lede' }, 'This browser can listen to the scale. Hang it, press its button to wake it, then connect.'));
    } else {
      hero = h('div', { class: 'setup-hero' }, h('h1', {}, 'One Chrome setting to turn on'), h('p', { class: 'lede' }, 'The WH-C06 broadcasts its weight instead of connecting, and Chrome only lets web apps listen to broadcasts with an experimental feature switched on.'));
    }
    view.replaceChildren(...[
      h('header', { class: 'screen-head' }, h('a', { class: 'back-btn', href: '#settings' }, '‹ Settings')),
      hero,
      h('ul', { class: 'checks' },
        check(s.chrome, s.android ? 'Chrome on Android' : 'Chrome', !s.chrome ? 'Other browsers (Samsung Internet, Firefox, iOS) cannot read the scale.' : s.android ? null : 'Desktop Chrome works for testing. Force is designed for Android phones.'),
        check(s.secure, 'Secure page (https)'),
        check(s.bluetooth, 'Web Bluetooth', s.bluetooth ? null : 'Turned off or not supported in this browser.'),
        check(s.scanning, 'Advertisement scanning', s.scanning ? (s.watch ? 'watchAdvertisements available' : 'requestLEScan available') : 'Needs the experimental flag below.')),
      s.ok || s.iOS ? null : steps,
      h('div', { class: 'setup-actions' },
        h('button', { class: 'btn primary wide', onclick: () => { render(); toast(detectSupport().ok ? 'All set' : 'Still not available. Did Chrome relaunch?'); } }, 'Check again'),
        s.ok ? h('button', { class: 'btn ghost wide', onclick: () => connectScale().then(() => (location.hash = '#pull')) }, 'Connect scale') : null),
      h('button', { class: 'link-btn', onclick: () => info('Why a flag?', 'Normal Bluetooth gadgets connect and stream data. This scale never accepts a connection: it shouts its weight in the short “advertisement” packets every Bluetooth device sends. Chrome’s API for reading those packets (watchAdvertisements) is still marked experimental, so it is behind a flag.') }, 'Why is this needed?'),
    ].filter(Boolean));
  };
  render();
}
