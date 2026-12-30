import { h, icon } from '../ui.js';

// The guided modes, grouped under one tab so the bottom bar stays short.
// A new mode is one entry here plus its route in app.js (tab: 'train').
const MODES = [
  { href: '#warmup', icon: 'warmup', title: 'Finger warm-up', sub: '7 short pulls from easy to strong. No known max needed.', tone: 'amber' },
  { href: '#cf', icon: 'cf', title: 'Critical force test', sub: '4 minutes of 7 s pulls, 3 s rest. Measures endurance.', tone: 'glacier' },
  { href: '#arc', icon: 'arc', title: 'ARC endurance', sub: 'Long, easy repeaters. You choose the time and weight.', tone: 'rose' },
  { href: '#strength', icon: 'strength', title: 'Max strength', sub: '3-6-9 ladders: a 4-week block, twice a week.', tone: 'violet' },
  { href: '#rehab', icon: 'rehab', title: 'Finger rehab', sub: '4-week pulley rehab block, guided by the scale.', tone: 'ok' },
];

export function mountTrain(view) {
  view.append(
    h('header', { class: 'screen-head' }, h('h1', {}, 'Train')),
    h('div', { class: 'mode-list' },
      MODES.map((m) => h('a', { class: 'mode-card', href: m.href },
        h('span', { class: `mode-icon ${m.tone}` }, icon(m.icon, 26)),
        h('span', { class: 'mode-text' }, h('b', {}, m.title), h('small', {}, m.sub)),
        icon('chevron', 20)))),
  );
}
