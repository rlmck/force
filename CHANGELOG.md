# Changelog

`APP_VERSION` (core.js) and `package.json` follow the release. `VERSION` in `site/sw.js` gets a `-n` suffix that is bumped on every deploy.

## Unreleased (sw `force-1.1.0-2`)

- Rehab: a working set aborted in its countdown (0 reps) no longer makes the session count toward the block.
- Rehab: overshoot is judged on the pull window only, both live and in History/CSV, so a spike after the rest cue no longer shows as an overshoot.
- Rehab: answering sharp pain Yes then No after "End the session here" no longer restarts the session.

## 1.1.0 (2026-12-01)

- **Rehab tab**: a 4-week, force-guided finger pulley rehab block (stage 4 of the rehab in *The Rock Climber's Training Manual*). 7 sessions every 4th day. It has a pre-session check, warm-up and cool-down checklists, a timed warm-up set, 3 × 6 × 10 s/5 s working sets with a target band on the gauge, an overshoot tone, pain ratings, and raise / repeat / drop / stop progression. Inferred values can be changed in Settings → Rehab.
- Rehab sessions appear in History, with JSON import/export and CSV rows.
- Simulator rehab sets, and `tools/sim-rehab.mjs` (also runs in CI).
- Pull: "Measure now" for the uninjured hand.

## 1.0.0 (2026-11-30)

- First release: Pull max test, 4-minute CF test with W′ and a data-quality rating, history with JSON/CSV export, simulator, Debug view.
- Service worker is network first and bypasses the HTTP cache when precaching.
- Setup screen: fixed stray "null" text and made the Chrome check clearer.
