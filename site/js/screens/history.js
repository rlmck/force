import { analyzeArc, analyzeCF, recordsToCSV, APP_VERSION, QUALITY_RULES, asymmetry, handsTitle } from '../core.js';
import { settings, db } from '../store.js';
import { h, icon, force, forceU, unit, pct, dateTime, toast, confirmSheet, infoButton, drawRepChart, drawTrace, shareFile, sparkline, nav } from '../ui.js';

const HAND = { L: 'Left hand', R: 'Right hand', B: 'Both hands' };

export function analyzeRecord(rec, opts) {
  return analyzeCF(rec.samples || [], { ...(rec.analysis || {}), ...(opts || {}), bodyweight: rec.meta?.bodyweight, repsCompleted: rec.repsCompleted });
}

export function exportPayload(records) {
  return JSON.stringify({ app: 'Force', appVersion: APP_VERSION, exportedAt: new Date().toISOString(), settings: settings.all(), records }, null, 1);
}
export const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

// ---- list --------------------------------------------------------------------------------------
export function mountHistory(view) {
  const list = h('div', { class: 'history-list' });
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const recs = Array.isArray(data) ? data : data.records;
      if (!Array.isArray(recs)) throw new Error('No records in this file.');
      let n = 0;
      for (const r of recs) {
        if (!r?.id || !['cf', 'pulls', 'rehab-block', 'rehab-session', 'strength-block', 'strength-session', 'strength-test', 'arc'].includes(r.type)) continue;
        await db.put(r);
        n++;
      }
      toast(`Imported ${n} record${n === 1 ? '' : 's'}`);
      render();
    } catch (err) {
      toast(`Import failed: ${err.message}`, 3500);
    }
    fileInput.value = '';
  });

  view.append(
    h('header', { class: 'screen-head row' }, h('h1', {}, 'History')),
    list,
    h('div', { class: 'export-bar' },
      h('button', { class: 'btn ghost', onclick: async () => shareFile(`force-${stamp()}.json`, exportPayload(await db.all()), 'application/json') }, icon('share', 18), 'Export JSON'),
      h('button', { class: 'btn ghost', onclick: async () => shareFile(`force-${stamp()}.csv`, recordsToCSV(await db.all(), (r) => analyzeRecord(r)), 'text/csv') }, icon('share', 18), 'Export CSV'),
      h('button', { class: 'btn ghost', onclick: () => fileInput.click() }, 'Import JSON'),
      fileInput),
  );

  async function render() {
    const recs = (await db.all()).filter((r) => r.type !== 'rehab-block' && r.type !== 'strength-block'); // blocks live on their own screens
    if (!recs.length) {
      list.replaceChildren(h('div', { class: 'empty-state' }, h('p', {}, 'Nothing saved yet.'), h('p', { class: 'muted' }, 'Pulls, CF tests, ARC, strength and rehab sessions are saved on this phone as you go.'), h('a', { class: 'btn primary', href: '#pull' }, 'Start pulling')));
      return;
    }
    let lastDay = '';
    const items = [];
    for (const r of recs) {
      const day = new Date(r.createdAt).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
      if (day !== lastDay) {
        items.push(h('h3', { class: 'day' }, day));
        lastDay = day;
      }
      items.push(r.type === 'cf' ? cfItem(r) : r.type === 'rehab-session' ? rehabItem(r) : r.type === 'strength-session' || r.type === 'strength-test' ? strengthItem(r) : r.type === 'arc' ? arcItem(r) : pullsItem(r));
    }
    list.replaceChildren(...items);
  }
  render();
}

function cfItem(r) {
  const a = analyzeRecord(r);
  const time = new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const statusTag = r.status === 'complete' ? null : h('span', { class: 'tag warn' }, r.status === 'aborted' ? 'Aborted' : r.status === 'running' ? 'In progress' : 'Interrupted');
  return h('a', { class: 'h-item', href: `#result/${r.id}` },
    h('div', { class: 'h-kind cf' }, 'CF'),
    h('div', { class: 'h-main' },
      h('div', { class: 'h-title' }, r.meta?.name || 'Unnamed', statusTag),
      h('div', { class: 'h-sub' }, `${time}, ${HAND[r.meta?.hand] || ''}`)),
    h('div', { class: 'h-value' }, a.cf != null ? h('span', {}, force(a.cf), h('small', {}, ` ${unit()}`)) : h('span', { class: 'muted' }, '—'), h('span', { class: `q q-${a.quality.rating}` }, a.quality.rating)));
}

function rehabItem(r) {
  const time = new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const res = r.result;
  const statusTag = r.status === 'complete' ? null
    : h('span', { class: `tag warn` }, { stopped: 'Stopped', aborted: 'Aborted', running: 'In progress', interrupted: 'Interrupted' }[r.status] || r.status);
  return h('a', { class: 'h-item', href: `#rehab-session/${r.id}` },
    h('div', { class: 'h-kind rehab' }, 'Rehab'),
    h('div', { class: 'h-main' },
      h('div', { class: 'h-title' }, r.strength ? handsTitle(r.meta.hand, r.strength.hand) : r.single ? 'Single rehab session' : r.meta?.name || r.meta?.finger || 'Rehab', statusTag),
      h('div', { class: 'h-sub' }, [time, r.single ? null : `session ${(r.sessionIndex ?? 0) + 1}`, r.week != null ? `week ${r.week + 1}` : null, r.meta?.finger].filter(Boolean).join(', '))),
    h('div', { class: 'h-value' }, h('span', {}, force(r.target), h('small', {}, ` ${unit()}`)),
      h('span', { class: 'muted small' }, res?.maxPain != null ? `pain ${res.maxPain}/10` : 'target')));
}

function strengthItem(r) {
  const time = new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const test = r.type === 'strength-test';
  const hit = (r.sets || []).reduce((n, s) => n + (s.repsHit || 0), 0);
  const loads = test ? (r.result?.loads || []).filter((x) => x.load > 0) : [];
  const planned = (r.plan || []).reduce((n, it) => n + it.reps, 0);
  const statusTag = r.status === 'complete' ? null
    : h('span', { class: 'tag warn' }, { aborted: 'Ended early', running: 'In progress', interrupted: 'Interrupted' }[r.status] || r.status);
  return h('a', { class: 'h-item', href: `#strength-session/${r.id}` },
    h('div', { class: 'h-kind strength' }, 'Str'),
    h('div', { class: 'h-main' },
      h('div', { class: 'h-title' }, test ? 'Load test' : r.level ? 'Strength (old routine)' : r.single ? 'Single ladder session' : '3-6-9 ladders', statusTag),
      h('div', { class: 'h-sub' }, [time, test || r.single ? null : `session ${(r.sessionIndex ?? 0) + 1}`, r.week != null ? `week ${r.week + 1}` : null, (r.grips || []).map((g) => g.name).join(', ')].filter(Boolean).join(', '))),
    test ? h('div', { class: 'h-value' }, h('span', {}, loads.length ? force(Math.max(...loads.map((x) => x.load))) : '—', h('small', {}, ` ${unit()}`)), h('span', { class: 'muted small' }, 'top load'))
      : h('div', { class: 'h-value' }, h('span', {}, `${hit}/${planned}`), h('span', { class: 'muted small' }, 'pulls')));
}

function arcItem(r) {
  const a = analyzeArc(r.samples || [], r.options, r.elapsed);
  const time = new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return h('a', { class: 'h-item', href: `#arc-session/${r.id}` },
    h('div', { class: 'h-kind arc' }, 'ARC'),
    h('div', { class: 'h-main' },
      h('div', { class: 'h-title' }, 'ARC endurance', a.complete ? null : h('span', { class: 'tag warn' }, 'Ended early')),
      h('div', { class: 'h-sub' }, `${time}, ${Math.round((r.elapsed || 0) / 60)} min at ${forceU(r.options?.target)}`)),
    h('div', { class: 'h-value' }, h('span', {}, `${a.counted}/${a.planned}`), h('span', { class: 'muted small' }, 'pulls')));
}

function pullsItem(r) {
  const names = [...new Set(r.pulls.map((p) => p.name || 'Unnamed'))];
  const best = Math.max(...r.pulls.map((p) => p.peak));
  const time = new Date(r.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return h('a', { class: 'h-item', href: `#session/${r.id}` },
    h('div', { class: 'h-kind pulls' }, 'Max'),
    h('div', { class: 'h-main' },
      h('div', { class: 'h-title' }, names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '')),
      h('div', { class: 'h-sub' }, `${time}, ${r.pulls.length} pull${r.pulls.length === 1 ? '' : 's'}`)),
    h('div', { class: 'h-value' }, h('span', {}, force(best), h('small', {}, ` ${unit()}`)), h('span', { class: 'muted small' }, 'best')));
}

async function deleteRecord(r) {
  if (await confirmSheet('Delete this record?', 'It is removed from this phone. Export it first if you want a copy.')) {
    await db.delete(r.id);
    toast('Deleted');
    nav('#history');
  }
}

// ---- pull session detail -----------------------------------------------------------------------
export function mountSession(view, id) {
  db.get(id).then((r) => {
    if (!r) return view.append(h('p', { class: 'empty' }, 'This record no longer exists.'));
    if (r.type !== 'pulls') return nav(r.type === 'arc' ? `#arc-session/${id}` : r.type === 'rehab-session' ? `#rehab-session/${id}` : r.type === 'strength-session' || r.type === 'strength-test' ? `#strength-session/${id}` : `#result/${id}`);
    const max = Math.max(...r.pulls.map((p) => p.peak));
    const byName = new Map();
    for (const p of r.pulls) {
      const k = p.name || 'Unnamed';
      const e = byName.get(k) || { L: 0, R: 0, B: 0 };
      e[p.hand] = Math.max(e[p.hand], p.peak);
      byName.set(k, e);
    }
    view.append(
      h('header', { class: 'screen-head' }, h('a', { class: 'back-btn', href: '#history' }, '‹ History'), h('h1', {}, 'Max pulls'), h('p', { class: 'lede' }, dateTime(r.createdAt))),
      h('div', { class: 'people' }, [...byName].map(([name, e]) => {
        const a = asymmetry(e.L, e.R);
        return h('div', { class: 'person' }, h('div', { class: 'person-name' }, name),
          h('div', { class: 'person-best' }, ['L', 'R', 'B'].filter((k) => e[k]).map((k) => h('span', {}, h('b', {}, k === 'B' ? 'Both ' : `${k} `), forceU(e[k])))),
          a ? h('div', { class: `asym${a.pct >= 10 ? ' warn' : ''}` }, a.weaker ? `${a.pct.toFixed(0)} % asymmetry, ${a.weaker === 'L' ? 'left' : 'right'} weaker` : 'Even left and right') : null);
      })),
      h('ol', { class: 'pull-list' }, r.pulls.map((p) => h('li', { class: 'pull-row' },
        h('span', { class: `hand-tag h-${p.hand}` }, p.hand === 'B' ? 'Both' : p.hand),
        h('span', { class: 'pull-name' }, p.name || 'Unnamed', h('small', {}, ` ${new Date(p.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`)),
        sparkline(p.samples, { w: 72, h: 24, max }),
        h('span', { class: 'pull-peak' }, force(p.peak), h('small', {}, ` ${unit()}`))))),
      h('div', { class: 'export-bar' },
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-pulls-${stamp()}.json`, exportPayload([r]), 'application/json') }, icon('share', 18), 'JSON'),
        h('button', { class: 'btn ghost', onclick: () => shareFile(`force-pulls-${stamp()}.csv`, recordsToCSV([r]), 'text/csv') }, icon('share', 18), 'CSV'),
        h('button', { class: 'btn danger-ghost', onclick: () => deleteRecord(r) }, icon('trash', 18), 'Delete')),
    );
  });
}

// ---- CF result ---------------------------------------------------------------------------------
const W_INFO = h('div', {},
  h('p', {}, 'W′ (“W prime”) is the work capacity you have above critical force: the total impulse you produced above your CF line during the test.'),
  h('p', {}, 'For every contraction it adds up the area between your force curve and the CF line wherever force was above CF, using the real time between readings (∫ max(F − CF, 0) dt, trapezoidal). Units are kg·s: 10 kg above CF held for 1 s is 10 kg·s.'),
  h('p', { class: 'muted' }, 'It depends on the CF value used, so changing the correction factor changes W′ too.'));
const CF_INFO = h('div', {},
  h('p', {}, 'Critical force is the highest intensity you can keep repeating without fatigue running away. In the 4-minute all-out test your force falls quickly and then levels off; that plateau (the end-test force) estimates CF.'),
  h('p', {}, 'Default here, following Giles et al. (2021): the average of the mean force of each of the last 6 contractions. Settings let you change the number of reps, use peak instead of mean force, and apply a correction factor.'),
  h('p', { class: 'muted' }, 'Baláš et al. (2024) found that few climbers could actually sustain the all-out CF for 12 minutes, so for training at or below CF some coaches set loads a little under it. “Lowest end rep” is shown as a more conservative figure.'));
const Q_INFO = h('div', {},
  h('p', {}, `Each rep's 7-second pull window is checked for coverage: time where consecutive readings were no more than ${QUALITY_RULES.pairGap * 1000} ms apart (wider if the scale is naturally slower). A rep needs at least ${QUALITY_RULES.minCoverage * 100} % coverage, no gap over ${QUALITY_RULES.maxGap} s and ${QUALITY_RULES.minSamples}+ readings. Patchy reps are left out of CF.`),
  h('p', {}, 'Good: every end rep usable, two or fewer patchy reps, average coverage of 85 % or more. Fair: CF computed but some reps were left out. Poor: test incomplete, or too few usable end reps (fewer than half) for a credible CF. No CF is shown in that case.'));

export function mountResult(view, id) {
  let cleanup = [];
  db.get(id).then((r) => {
    if (!r) return view.append(h('p', { class: 'empty' }, 'This record no longer exists.'));
    if (r.type === 'arc') return (nav(`#arc-session/${id}`));
    if (r.type === 'rehab-session') return (nav(`#rehab-session/${id}`));
    if (r.type === 'strength-session' || r.type === 'strength-test') return (nav(`#strength-session/${id}`));
    if (r.type !== 'cf') return (nav(`#session/${id}`));
    const body = h('div');
    view.append(body);
    const render = () => {
      const a = analyzeRecord(r);
      const ro = new ResizeObserver(() => draw());
      const repCanvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': 'Per-rep force: bars are mean force, ticks are peak, dashed line is CF' });
      const traceCanvas = h('canvas', { class: 'chart', role: 'img', 'aria-label': 'Force trace over the test with W′ shaded above CF' });
      const draw = () => { drawRepChart(repCanvas, a); drawTrace(traceCanvas, r.samples, a); };
      const current = settings.analysisOptions();
      const usedOpts = r.analysis || {};
      const differs = ['endReps', 'correction', 'metric'].some((k) => current[k] !== usedOpts[k]);
      const status = r.status === 'complete' ? null : h('span', { class: 'tag warn' }, r.status === 'aborted' ? 'Aborted' : 'Interrupted');
      const stat = (label, value, sub, extra) => h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label, extra || null), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null);
      const fixed = (x, d = 0) => (x == null ? '—' : x.toFixed(d));

      body.replaceChildren(
        h('header', { class: 'screen-head' },
          h('a', { class: 'back-btn', href: '#history' }, '‹ History'),
          h('h1', {}, r.meta?.name || 'Unnamed', status),
          h('p', { class: 'lede' }, [dateTime(r.createdAt), HAND[r.meta?.hand], r.meta?.bodyweight ? `${r.meta.bodyweight} kg` : null, r.meta?.notes || null, r.source === 'sim' ? 'Simulated' : null].filter(Boolean).join(', '))),
        h('div', { class: 'cf-hero' },
          h('div', { class: 'cf-hero-label' }, 'Critical force', infoButton('Critical force', CF_INFO)),
          a.cf != null
            ? h('div', { class: 'cf-hero-num' }, force(a.cf), h('span', {}, unit()))
            : h('div', { class: 'cf-hero-none' }, h('div', { class: 'cf-hero-nocf' }, 'No CF'), h('p', {}, a.cfReason)),
          h('div', { class: `quality q-${a.quality.rating}` }, h('b', {}, `${a.quality.rating} data`), h('span', {}, a.quality.reasons.join(' ')), infoButton('Data quality', Q_INFO))),
        h('div', { class: 'stats' },
          stat('End-test force', forceU(a.endTestForce), a.correction !== 100 ? 'before correction' : 'no correction applied'),
          stat('W′', a.wPrime != null ? `${fixed(a.wPrime)} kg·s` : '—', 'impulse above CF', infoButton('W′', W_INFO)),
          stat('CF of body weight', a.cfPctBW != null ? pct(a.cfPctBW, 1) : '—', r.meta?.bodyweight ? null : 'add body weight to see this'),
          stat('CF of rep 1 peak', pct(a.cfPctRep1)),
          stat('Peak force', forceU(a.peakForce), a.ref != null ? `rep 1 peak ${forceU(a.ref)}` : null),
          stat('Lowest end rep', forceU(a.cfMin), 'conservative training load')),
        h('p', { class: 'definition' }, a.definition, ' W′ = Σ ∫ max(F − CF, 0) dt over each contraction.'),
        differs ? h('button', { class: 'link-btn', onclick: async () => { r.analysis = current; await db.put(r); render(); toast('Recalculated with current settings'); } }, `Recalculate with current settings (${current.endReps} reps, ${current.metric}, ${current.correction} %)`) : null,
        h('h2', { class: 'chart-title' }, 'Force per rep'),
        h('p', { class: 'chart-legend' }, h('i', { class: 'lg amber' }), 'mean', h('i', { class: 'lg glacier' }), 'used for CF', h('i', { class: 'lg tick' }), 'peak', h('i', { class: 'lg bad' }), 'patchy signal'),
        repCanvas,
        h('h2', { class: 'chart-title' }, 'Force over time'),
        h('p', { class: 'chart-legend' }, h('i', { class: 'lg amber' }), 'W′ above CF', h('i', { class: 'lg dash' }), 'CF'),
        traceCanvas,
        a.warnings.length ? h('div', { class: 'warnings' }, h('h2', {}, 'Protocol checks'), h('ul', {}, a.warnings.map((w) => h('li', {}, w.text)))) : h('p', { class: 'ok-note' }, 'Protocol checks passed: full rests, pulls on cue, clear fatigue curve.'),
        h('details', { class: 'rep-table-wrap' }, h('summary', {}, 'Rep by rep'),
          h('table', { class: 'rep-table' },
            h('thead', {}, h('tr', {}, ['Rep', 'Peak', 'Mean', 'W′', 'Cover', 'Gap'].map((c) => h('th', {}, c)))),
            h('tbody', {}, a.reps.map((rp) => h('tr', { class: `${rp.valid ? '' : 'bad'} ${a.included.includes(rp.index) ? 'incf' : ''}` },
              h('td', {}, rp.index + 1), h('td', {}, force(rp.peak)), h('td', {}, force(rp.mean)), h('td', {}, rp.wPrime != null ? rp.wPrime.toFixed(0) : '—'),
              h('td', {}, `${Math.round(rp.coverage * 100)}%`), h('td', {}, `${rp.maxGap.toFixed(1)}s`))))),
          h('p', { class: 'muted small' }, `Effective sample rate ${a.quality.rate.toFixed(1)} Hz. Longest gap in a pull ${a.quality.maxGap?.toFixed(2) ?? '—'} s.`)),
        h('div', { class: 'export-bar' },
          h('button', { class: 'btn ghost', onclick: () => shareFile(`force-cf-${(r.meta?.name || 'test').replace(/\W+/g, '-')}-${stamp()}.json`, exportPayload([r]), 'application/json') }, icon('share', 18), 'JSON'),
          h('button', { class: 'btn ghost', onclick: () => shareFile(`force-cf-${(r.meta?.name || 'test').replace(/\W+/g, '-')}-${stamp()}.csv`, recordsToCSV([r], (x) => analyzeRecord(x)), 'text/csv') }, icon('share', 18), 'CSV'),
          h('button', { class: 'btn danger-ghost', onclick: () => deleteRecord(r) }, icon('trash', 18), 'Delete')),
      );
      requestAnimationFrame(draw);
      ro.observe(body);
      cleanup.forEach((f) => f());
      cleanup = [() => ro.disconnect()];
    };
    render();
  });
  return () => cleanup.forEach((f) => f());
}
