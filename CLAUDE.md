# Force: working notes for Claude

Offline PWA for climbers that reads a Weiheng WH-C06 Bluetooth crane scale from Android Chrome. It has a finger warm-up, a Pull max test, a 4-minute critical force (CF) test, a max strength block (Steve Bechtel's 3-6-9 ladders), and a 4-week finger pulley rehab block. Live at https://rlmck.github.io/force/.

Read these before changing the matching area:

| File | What it covers |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | Modules, routing, data flow, record shapes, settings |
| [METHODS.md](METHODS.md) | Every analysis, strength and rehab rule, with sources. This is the spec for `core.js` |
| [PROTOCOL.md](PROTOCOL.md) | How the scale's BLE adverts are decoded |
| [BACKLOG.md](BACKLOG.md) | Known bugs, open questions and things to check on the real scale |
| [CHANGELOG.md](CHANGELOG.md) | What changed in each release |
| [site/game/rules.js](site/game/rules.js) | Force Routes, the climbing game at `/game/`. Its rules are pure and tested in `test/game.test.mjs`; it reuses `source.js` for the scale. The 3D climb is `world3d.js` (three.js) with the climber's skeleton in `rig3d.js`; a Portland route is climbed on its real face (`PortlandView.cliff()`), with the island drawn behind and the rock shader shared in `rock.js` (`?flat=1` for the made-up crag); `draw.js` is the 2D fallback. The home screen is Portland in 3D (`portland3d.js`, crag data in `crags.js`, terrain from `tools/portland/build.py`, then the 1 m LIDAR patches round each crag from `tools/portland/build_ea.py`) |

## Commands

The user develops on Windows in **Git Bash**. Commands written for them in docs should be Git Bash commands.

```bash
npm test                              # node --test test/*.test.mjs (Node 20+, no dependencies, no npm install)
node tools/sim-cf.mjs 1               # headless simulated CF test (seed)
node tools/sim-rehab.mjs 1 8 1,1,2    # headless rehab session: seed, target kg, pain per working set
node tools/sim-warmup.mjs 1 50        # headless warm-up: seed, simulated max kg
node tools/sim-strength.mjs 1 1 20 LR  # headless 3-6-9 ladder session: seed, session 1–8, load kg, LR or B
node tools/serve.mjs                  # serves site/ at http://localhost:5173/ (Web Bluetooth works on localhost)
# game: http://localhost:5173/game/ (?sim=1&route=q1 plays a route by itself; ?all=1 unlocks every route)
node tools/make-icons.mjs             # regenerate site/icons/*
```

CI (`.github/workflows/pages.yml`) runs `npm test`, `sim-cf 1`, `sim-rehab 1` and `sim-strength 1` on every push to `main`, then deploys `site/` to GitHub Pages. **A push to `main` is a production deploy.**

## Ground rules

- **No build step and no dependencies.** `site/` is served as-is: plain ES modules, no framework, no bundler. Don't add npm packages. The one exception is three.js for the game's 3D climb, copied as files into `site/game/vendor/` (Ross agreed, 18 Dec 2026); don't add more.
- **All maths lives in `site/js/core.js` as pure functions** (the game's rules live in `site/game/rules.js`, also pure) with no DOM or browser APIs, so Node can test it. Screens call into it. New analysis means a new tested function in `core.js`, not logic in a screen.
- **METHODS.md is the spec.** If you change a threshold, rule or default in `core.js`, update METHODS.md in the same change, and the other way round.
- **Rehab numbers come from the book or are marked Inferred.** Every number is in the frozen `REHAB_DEFAULTS`. Values from *The Rock Climber's Training Manual* carry a page reference. Judgement calls are labelled **Inferred** in METHODS.md and listed in `REHAB_INFERRED` (min/max/step) so Settings can change them. Never present an Inferred value as the book's. Keep the "not medical advice" framing and the safety text.
- **Times are seconds from `performance.now()` (`now()` in `source.js`); forces are kg after software tare.** Samples are `[t, kg]` pairs. Convert to N only for display (`force()` in `ui.js`).
- **Raw data is kept.** CF, strength and rehab records store raw timestamped samples, and results are re-derived from them on view and export. Don't store only derived numbers.
- **Never interrupt a running test.** Signal gaps are marked, not fatal. The router blocks navigation away from a running warm-up, CF test, strength or rehab session.
- DOM is built with `h(tag, attrs, ...children)` from `ui.js` (`'svg:rect'` for SVG). It skips `null`/`false` children; `Element.append` does not, which is why `rehab.js` has `put()`.
- Code style: 2-space indent, single quotes, semicolons, arrow functions, long lines are fine. Comments say *why*. Match the surrounding file.
- UI copy is plain British English (programme, metres), short sentences, sentence case. Cite book pages as "(p. 182)".

## Release checklist

Every change that touches `site/`:

1. If you added, renamed or removed a file in `site/`, update `SHELL` in `site/sw.js`.
2. Bump `VERSION` in `site/sw.js` (e.g. `force-1.1.0-1` → `force-1.1.0-2`). Without this, installed phones keep the old cache when offline.
3. For a feature release, bump `APP_VERSION` in `core.js` and `version` in `package.json` together, and change the `sw.js` prefix to match.
4. Add a line to CHANGELOG.md.
5. `npm test`, plus the sim tool for the area you touched.
6. Commit only when the user asks. Pushing deploys.

## Testing

- Unit tests: `test/core.test.mjs` (parser, CF, quality, pulls, CSV), `test/rehab.test.mjs` (schedule, targets, progression, time in band), `test/warmup.test.mjs` (warm-up targets and rough max, plus a simulated run), `test/strength.test.mjs` (ladder timing, weeks, schedule, plan, pull checks, simulated run), `test/sim.test.mjs` (end-to-end with the simulator). They use `node:test` and `node:assert/strict`.
- Screens have no automated tests. To check UI changes, run `node tools/serve.mjs` and open http://localhost:5173/?sim=1 (the simulator is not in Settings; `?sim=0` turns it off). The simulator drives the warm-up, the Pull screen, full CF tests, strength sets and rehab sets.
- The real scale has not been fully verified yet (packet rate, lag, auto-sleep). See BACKLOG.md. Don't tune constants to assumed hardware behaviour without saying so.
