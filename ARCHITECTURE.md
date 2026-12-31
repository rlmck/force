# Architecture

Force is a static site in `site/`, served as plain ES modules with no build step. The analysis code (`core.js`) is pure and runs the same way in the browser and in Node tests. Everything else is browser glue.

```
WH-C06 adverts ──► source.js (ForceSource) ──'sample' event──► screens (pull / cf / rehab)
   or sim.js  ─┘     parse, tare, timestamps                         │  record raw [t, kg] samples
                                                                     ▼
                                                    store.js (IndexedDB 'force' / 'records')
                                                                     │
                                       core.js analyses re-run on view and export (history.js, CSV, JSON)
```

## Files

| Path | Role |
|---|---|
| `site/index.html` | Shell: `#topbar`, `#main`, `#tabbar`. Loads `js/app.js` |
| `site/js/app.js` | Boot, hash router, tab bar, scale chip, `connectScale()`, screen wake lock, crash recovery on load |
| `site/js/core.js` | **Pure maths.** WH-C06 parser, sample statistics, pull detector, CF analysis, rehab schedule, targets and set analysis, CSV. No DOM |
| `site/js/source.js` | `source` singleton (`ForceSource`, an `EventTarget`). Web Bluetooth scanning, simulator, software tare, packet log, signal state |
| `site/js/sim.js` | Seeded fake climber (`SimModel`) and irregular packet stream (`SimStream`). Used by `source.js` and the Node tools |
| `site/js/store.js` | `settings` (localStorage key `force.settings`) and `db` (IndexedDB) |
| `site/js/ui.js` | `h()` DOM helper, icons, sheets and toasts, hold buttons, steppers, `Gauge`, canvas charts, `shareFile` |
| `site/js/audio.js` | Web Audio cues. `scheduleCF(t0, protocol)` schedules pull/rest beeps for any protocol; `beep('warn')` is the overshoot tone |
| `site/js/screens/*.js` | One module per screen: `pull`, `train` (hub for the guided modes), `warmup`, `cf`, `arc`, `strength`, `rehab`, `history`, `settings` (Settings also has Debug and Setup) |
| `site/js/screens/arc-flight.js` | The ARC flight on screen: bird picker for the setup page, and the full-screen view. `arc.js` keeps the session itself and falls back to its plain gauge if WebGL2 is missing or lost |
| `site/js/screens/arc-analysis.js` | The detailed ARC analysis: the zoomable chart of every reading, the sums for the stretch shown, and the breakdown. Used by the result page and `#arc-session/<id>` |
| `site/js/flight/*.js` | The flight. `places.js` (six places, colours, land heights, the camera's views and slow drift in `SHOTS`/`viewAt`, and `clearOf`, which plants trees close to the path but clear of the bird and the camera: pure), `birds.js` (bird meshes: pure), `scene.js` (`FlightScene`, raw WebGL2: land in strips, sky, weather, birds, silk), `sound.js` (`FlightSound`, all made live with Web Audio, no recordings) |
| `site/sw.js` | Service worker. Network first (2.5 s timeout), cache fallback. `SHELL` list and `VERSION`. `keepFresh()` in `app.js` looks for a new one on every return to the app and every 2 min, and reloads once it has taken over (never during a session; asks first if the scale is connected) |
| `tools/` | `serve.mjs` (local server), `sim-cf.mjs`, `sim-rehab.mjs` and `sim-warmup.mjs` (headless runs, also used in tests and CI), `make-icons.mjs` |
| `test/` | `node:test` suites for `core.js` and the simulator |

## Routing

Hash routes, `#name/arg`. `route()` in `app.js` maps `name` to a `mount(view, arg)` function. A mount builds into a fresh `<section>` and may return a cleanup function, which runs before the next route.

| Hash | Screen |
|---|---|
| `#train` | What each hand does (strength, rehab, rest), Start, and the set sessions (warm-up, ARC, CF test). Starts `#rehab/run` or `#strength/run` |
| `#plans` | Links to the rehab and max strength pages and the load test |
| `#warmup` | Finger warm-up: setup, run and result (module state, nothing saved) |
| `#pull` (default) | Pull max test. The bottom bar has four tabs: Pull, Train, History, Settings |
| `#cf` | CF test setup, run and result |
| `#arc`, `#arc-session/<id>` | ARC endurance setup, run and result (module state), and a saved session |
| `#strength`, `#strength/new`, `#strength/test`, `#strength/single`, `#strength/<blockId>`, `#strength/run` | Max strength home, new block form, load test setup, single session form, block page, runner (block, single or test: `run.mode`) |
| `#rehab`, `#rehab/new`, `#rehab/single`, `#rehab/<blockId>`, `#rehab/run` | Rehab home, new block form, single session form, block page, session runner |
| `#history`, `#result/<id>`, `#session/<id>`, `#rehab-session/<id>`, `#strength-session/<id>` | History list and detail views |
| `#settings`, `#debug`, `#setup` | Settings, packet debug view, browser check |

While `warmupRunning()`, `cfRunning()`, `arcRunning()`, `strengthRunning()` or `rehabRunning()` is true, the router sends every other hash back to the running screen.

**Back button = up a level.** The history stack is kept at two entries, `[base, screen]`. In-app moves replace the screen entry: use `nav('#x')` from `ui.js`, never `location.hash = …` (that pushes an entry). Plain `<a href="#…">` clicks are caught in `app.js` and go through `nav()`. Android back pops to `base`; `app.js` pushes the screen entry back and moves to `parentOf(screen)`: mode screens and `#plans` → `#train`, rehab and strength home → `#plans`, `#train`/`#history`/`#settings` → `#pull`, details → `#history`, `#debug`/`#setup` → `#settings`, block pages → the mode's home. On `#pull`, back leaves the app. A screen with inner steps sets `backHook.fn` (reset on every route); it returns true if it handled back: the CF signal check goes back to the details, and the rehab and strength runners go to the block page when no set has started or the session is saved.

The rehab runner (`#rehab/run`) is a small state machine in module state `run`: `info → preflight → set ⇄ between → result` (`info` is skipped when `rehabInfoHidden` is set; the target is chosen on the block page). `run.locked` becomes true when the first timed set starts (that's when the session record is created) and false once it is saved.

**Hand by hand.** `train.js` keeps each hand's choice in `settings.hands`, builds the session with `handsPlan` and calls `startHandsRehab` (rehab on one hand, with or without strength on the other) or `startHandsStrength`. In the rehab runner `run.hands` is then set: `run.plan` holds both hands' items, `run.ready` holds when each hand is rested, and `handsBetweenView` replaces `betweenView`. A new 4-week block is saved only when its first set starts.

## The force source

`source` (from `source.js`) is the only way screens get data.

- `source.mode`: `none | ble | sim`. `source.status`: `idle | picking | scanning | error`.
- Events: `sample` (`detail = { t, raw, f, hex, parsed, dup }`, `f` is tared kg), `status`, `tare`.
- `source.value`: latest tared kg. `source.zero()`: software tare from the last ~0.6 s.
- `source.signal()`: `none | waiting | live | stale (> 1 s) | lost (> 3 s)`, with `off: true` after 10 s (the top-bar chip then says "Scale off: turn it on"). `source.stats(windowS)`: rate, jitter, gaps, steady seconds.
- Simulator hooks: `simStartCF(t0)`, `simStartSet(t0, protocol, target)`, `simStartWarmup(t0, protocol, efforts)`, `simStartStrength(t0, protocol, target, topSet)`, `simStartArc(t0, protocol, target)`, `simStopCF()`, `simQuiet(on)`.
- The simulator is a developer tool, not in Settings. Open the app with `?sim=1` to turn it on and `?sim=0` to turn it off (it persists in `settings.simulator`). While it is on, tapping the scale chip offers to turn it off.
- `now()` is `performance.now() / 1000`. All test timelines use it.

Timed screens (CF test, rehab sets) set `t0 = now() + countdown`, listen to `sample`, and store `[t − t0, kg]`, rounded to ms and 0.01 kg. Phase and rep come from `phaseAt(el, protocol)` and `repWindow(i, protocol)` in `core.js`.

## Records (IndexedDB)

Database `force` v1, one object store `records` (keyPath `id`, index `createdAt`). `db.put` adds `appVersion` and `updatedAt`. IDs come from `newId(prefix)`.

| `type` | ID prefix | Main fields |
|---|---|---|
| `pulls` | `pulls-` | `pulls: [{ hand, name, peak, start, duration, at, samples }]`, `source`, `settings` |
| `cf` | `cf-` | `status` (`running → complete / aborted / interrupted`), `meta {name, hand, bodyweight, notes}`, `protocol`, `analysis` (CF options used), `settings`, `tare`, `samples`, `repsCompleted`, `events` |
| `rehab-block` | `rehab-` | `status` (`active / stopped / complete`), `meta {name, hand, finger, grip, restWeeks, baseline, healthyMax, startDate}`, `start`, `nextTarget`, `drops`, `log: [{ sessionId, index, date, target, repsHit, planned, maxPain, sharp, action, next, reason }]`, `otherTarget` (uninjured hand's next target, once a session has used it), `lastDecision`, `previousBlockId`, `events` |
| `strength-block` | `strength-` | `status` (`active / complete`), `meta {protocol: '3-6-9', hands ('LR' or 'B'), sessions, startDate, grips: [{ name, targets {L,R} or {B} (load), start }]}`, `log: [{ sessionId, index, date, week, ladders, grips: [{ grip, hand, target, repsHit, planned, started }] }]`, `previousBlockId`, `events`. 1.4.0 blocks have `meta.level` and are shown as the old routine |
| `strength-session` | `strengths-` | `blockId`, `sessionIndex`, `date`, `status` (`running → complete / aborted / interrupted`), `protocol`, `week`, `hands`, `grips` (loads used), `suggested`, `plan` (from `strengthPlan`), `options`, `sets: [{ grip, gripName, set (ladder), hand, target, protocol {reps, works, work, rest}, samples, repsCompleted, status, repsHit, allHit, events }]`, `result {counts, summary}` |
| `arc` | `arc-` | `status` (`running → complete / ended / interrupted`), `endedBy` (`complete / user`, and `missed` before 1.25.1), `options` (from `arcOptions`, rebuilds the plan), `block` (`id`, `week`, `weeks`, only when done in a training block), `elapsed` (session seconds, pauses excluded), `samples` (session time, for counting), `readings` (since 1.24.0: every reading as `[t, kg]` on real time from the first pull cue, pauses included), `events` (`{ t, kind: pause / resume / skip / tare, el, why, tare }`, `el` = session time, `why` = `user / away / signal / missed`), `recorded` (real time at the end), `source`, `tare`. Saved every 30 s while running. Deleted if nothing was pulled |
| `strength-test` | `strengtht-` | `date`, `status`, `protocol: 'load-test'`, `hands`, `grips`, `plan` (from `strengthTestPlan`), `options`, `sets: [{ test, grip, gripName, hand, protocol {reps 1, work 12, rest}, samples, peak, hold, load }]`, `result {counts, loads: [{ grip, gripName, hand, peak, hold, load }]}`. Shown at `#strength-session/<id>` |
| `rehab-session` | `rehabs-` | `blockId`, `sessionIndex`, `date`, `status` (`running → complete / aborted / stopped / interrupted`), `target`, `suggested`, `options` (rehab options used), `strengthOptions` (for the other-hand sets), `otherHand` (`{ hand, used, target (next), action, hit, planned, sets }` when other-hand sets were done), `strength` (`{ hand, load, ladders, grip, hit, planned }` when the session was started from Train with ladders on the other hand; those sets are `kind: 'other'` with `set`, `gripName` and a ladder protocol), `check`, `warmup`, `cooldown` (null since 1.2.0; older records hold the old checklist answers), `sets: [{ kind ('warmup' / 'work' / 'other' = uninjured hand, analysed with `analyzeStrengthSet`), hand (other only), target, protocol, samples, repsCompleted, status, pain (null since 1.4.0-2; older sessions only), sharp, allHit, allHitAuto, repsHit, repsHitAuto, overshootReps, events }]`, `result` |

Things to keep in mind:

- The block's `log` is the source of truth for progression and the schedule. Session records hold the raw data. Deleting a session leaves its log line.
- Strength and rehab sessions with `single: true` were run outside a block: `blockId` and `sessionIndex` are null and no block changes.
- Only sessions that "count" get a log line (see METHODS.md → Rehab). Others are saved and listed on the block page.
- Records saved with `status: 'running'` are turned into `interrupted` on the next load (`recoverInterrupted` in `cf.js`, `recoverRehab` in `rehab.js`).
- JSON import `put`s records by `id`, so importing overwrites a record with the same id.
- No schema migrations exist yet. If a shape changes, read old records defensively (`?.`, `??`) or bump the DB version with an upgrade step.

## Settings (localStorage)

`force.settings` holds `units` (`kg | N`), `pullThreshold`, `endReps`, `correction`, `metric`, `sound`, `vibration`, `simulator`, `setupSeen`, `rehabInfoHidden`, `rehab` (overrides for the Inferred rehab values), `strengthInfoHidden`, `strength` (overrides for `STRENGTH_INFERRED`), `warmupGrip`, `warmup` (pull and rest length overrides), `hands` (Train's choice per hand, `handsSetup`), `arc` (the last ARC setup) and `arcBlock` (the ARC training block: `id`, `startDate`, `weeks`, `base`, `step`, `done` dates, `on`). Settings groups them by mode in collapsible sections (only General starts open): General, Warm-up, Pull, Critical force, Max strength, Rehab, Scale. Use `settings.analysisOptions()` for CF and `settings.rehabOptions()` for rehab; the latter clamps through `rehabOptions()` in `core.js`. CF and rehab records save the options they were analysed with.

## Analysis entry points (`core.js`)

- Scale: `parseWHC06(bytes)`, `encodeWHC06(kg)` (for the simulator and tests).
- Signal: `rateStats`, `steadyFor`, `typicalInterval`, `coverage`, `maxGapIn`.
- Integration on irregular samples: `trapz`, `integrateAbove`, `valueAt`, `timeInBand` (all exact for piecewise-linear F).
- Pull: `createPullDetector`, `asymmetry`.
- CF: `CF_PROTOCOL`, `CF_DEFAULTS`, `repWindow`, `phaseAt`, `analyzeRep`, `analyzeCF`, `cfDefinition`.
- Max strength: `STRENGTH_DEFAULTS`, `STRENGTH_INFERRED`, `STRENGTH_HANDS`, `strengthOptions`, `strengthSessions`, `strengthWeek`, `ladderProtocol`, `strengthPlan`, `strengthSessionLength`, `strengthStart`, `strengthBand`, `analyzeStrengthSet`, `strengthSummary`. The schedule uses `planSessions` (number or repeating pattern of gaps) and `sessionCalendar`, the general forms of `rehabPlan` and `rehabCalendar`. Protocols may carry `works` (per-rep pull lengths); `repWindow`, `phaseAt` and `totalDuration` handle it.
- Rehab: `REHAB_DEFAULTS`, `REHAB_INFERRED`, `rehabOptions`, `rehabSchedule`, `rehabPlan`, `rehabCalendar`, `startingTarget`, `nextTarget`, `rehabBand`, `analyzeRehabSet`, `summarizeRehabSession`, date helpers `localISO`, `addDays`, `daysBetween` (calendar days as `YYYY-MM-DD`, DST-safe).
- Hand by hand: `HANDS_DEFAULTS`, `HAND_JOBS`, `HAND_GRIPS`, `handsSetup`, `handsPlan`, `handsTitle`.
- Warm-up: `WARMUP_DEFAULTS`, `WARMUP_INFERRED`, `WARMUP_GRIPS`, `warmupOptions`, `effortWord`, `warmupEstimates`, `warmupTarget`, `warmupBand`, `analyzeWarmup`.
- ARC: `ARC_DEFAULTS`, `ARC_LIMITS`, `ARC_HANDS`, `arcOptions`, `arcPlan` (the whole session as blocks on one timeline), `arcPhaseAt`, `arcHand`, `arcBlockAt` (week and target of a training block today), `arcBlockTargets`, `arcBlockStep`, `arcBlockCounts`, `arcCues`, `arcCounts`, `arcSilent`, `arcMisses`, `analyzeArc`, `analyzeArcRecording` (the detailed analysis, on real time, with `forceBetween`, `findPulls`, `signalGaps` and `arcSessionTime`), `arcReadingsCSV`, and for the flight `followForce` (smooths the live readings for display), `arcLift`, `arcFlight`, `glideStep`, `arcSpeeds`, `arcWave`. `cuePlayer` in `audio.js` queues cues a moment ahead, so a session can pause.
- Export: `CSV_HEADER`, `recordsToCSV(records, analyze)`.
