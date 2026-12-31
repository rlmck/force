# Force

Finger-strength testing for climbers using a **Weiheng WH-C06** Bluetooth crane scale. It is an installable, offline web app for **Android Chrome**.

**Live app: https://rlmck.github.io/force/**

- **Warm-up**: a guided finger warm-up for anyone, no known max needed. Half crimp or 3 finger drag on a 20 mm edge, 7 short pulls from easy to strong but controlled, with targets from pull 3 and a rough max for today at the end.
- **Pull**: quick max test. Shows live force on a gauge with the peak held. Logs each pull for Left, Right or Both with a name, and shows the asymmetry between hands.
- **CF test**: the 4-minute all-out critical force test (24 × 7 s pull / 3 s rest). Gives CF, W′ and a data-quality rating.
- **ARC endurance**: long, easy repeaters. Choose the target weight in 0.1 kg steps, the time, pull and rest length, sets and hands. 7 s on, 3 s off by default, with soft sounds for pull and rest. Runs in landscape, can be paused, and missed pulls don't fail it. You fly a British bird you choose through six places from first light to night: it climbs as you pull and glides when you let go, with weather, music and a camera that moves on every few minutes. There is also a plain gauge.
- **Max strength**: Steve Bechtel's 3-6-9 ladders on the scale. 3, 6 and 9 s pulls, a 4-week block twice a week (3, 4, 5, then 3 ladders per grip with an extra 12 s pull), then retest. 1 to 4 grips, left then right or both hands. The scale checks each pull. A **load test** (one all-out 12 s pull per grip) sets your ladder loads, and a **single session** runs ladders outside a block.
- **Hand by hand** (Train): give each hand strength, rehab or rest and run it as one session, such as rehab on the left with 3-6-9 ladders on the right during the rests.
- **Rehab**: a 4-week, progressive, force-guided finger pulley rehab block on the injured hand (stage 4 of the five-stage rehab in *The Rock Climber's Training Manual*). 10 sessions, one every 3rd day. Each session starts with one info page (safety, warm-up and cool-down, which you can hide), then a timed warm-up set and 3 × 6 × 10 s working sets with a target band on the gauge, an overshoot tone, pain ratings, and an automatic raise / repeat / drop / stop for the next target. A **single session** runs the same sets at a target you set, outside any block. Not medical advice: see the safety notes in the app.
- **History**: everything is stored on the phone (IndexedDB), including raw timestamped samples. Rehab sessions are listed here too. Export as JSON or CSV through the share sheet, and import JSON.
- **Settings**: grouped by mode (General, Warm-up, Pull, Critical Force, Rehab, Scale), with a **Debug** view for raw adverts, packet rate and jitter.

See [PROTOCOL.md](PROTOCOL.md) for how the scale's Bluetooth adverts are decoded, and [METHODS.md](METHODS.md) for the CF, W′, data-quality and rehab rules and references. Developer docs: [ARCHITECTURE.md](ARCHITECTURE.md), [BACKLOG.md](BACKLOG.md), [CHANGELOG.md](CHANGELOG.md), and [CLAUDE.md](CLAUDE.md) for working with Claude Code.

## Turn on scanning in Chrome (Android)

The WH-C06 broadcasts its weight rather than connecting. Chrome only lets web apps read broadcasts when an experimental feature is switched on.

1. Open Chrome on the phone and type this into the address bar (links to `chrome://` pages are blocked, so it has to be typed or pasted):
   `chrome://flags/#enable-experimental-web-platform-features`
2. Set **Experimental Web Platform features** to **Enabled**.
3. Tap **Relaunch** at the bottom. Chrome restarts.
4. Open the app and tap **Check again** on the setup screen (Settings → Setup and browser check).
5. Bluetooth must be on. Allow Chrome **Nearby devices**, or **Location** on older Android, when it asks.

To install: Chrome menu ⋮ → **Add to Home screen** (or **Install app**).

iPhone and iPad have no Web Bluetooth. The app shows an "Android Chrome required" screen there.

## Using it

1. Hang the scale and press its button to wake it.
2. Tap **Connect scale** (top right) and choose the scale in Chrome's picker.
3. **Pull**: tap **Reset** before each person or hand. Reset zeroes the scale and clears the peak.
4. **CF test**: enter the details. Start unlocks after 10 s of steady signal. Keep your hands off the scale when you press Start, because the scale re-zeroes then. Keep the screen on and stay in the app until the test ends.

## Run locally

In Git Bash, from the repo folder (e.g. `~/force`):

```bash
cd ~/force
npm test                 # unit tests (Node 20+; no npm install needed, there are no dependencies)
node tools/sim-cf.mjs 1  # headless simulated 24-rep CF test, prints the analysis (any seed)
node tools/sim-rehab.mjs 1 8 1,1,2  # headless rehab session: seed, target kg, pain per set
node tools/serve.mjs     # serves ./site on http://localhost:5173/
```

Open http://localhost:5173/ in Chrome. Web Bluetooth works on `localhost`. Open http://localhost:5173/?sim=1 to try the app without the scale (`?sim=0` turns the simulator off). In a rehab set the simulated climber pulls to the target, with the odd overshoot.

There is no build step. `site/` is the deployed app as plain ES modules.

## Redeploy

Every push to `main` runs the tests and publishes `site/` to GitHub Pages (`.github/workflows/pages.yml`). In Git Bash, in the repo folder:

```bash
cd ~/force
git add -A
git commit -m "Describe the change"
git push
gh run watch            # optional: follow the deploy
```

If you add or rename files in `site/`, add them to `SHELL` in `site/sw.js`, and bump `VERSION` there on every release. The service worker fetches from the network first (2.5 s timeout) and falls back to its cache offline, so phones get a new deploy on the next launch with signal.

To regenerate the icons: `node tools/make-icons.mjs`.

## Known limitations

- **Needs a Chrome flag** (above), and it works only in Android or desktop Chrome. No iOS, Firefox or Samsung Internet.
- **Background = no data.** Chrome stops delivering adverts when the screen locks or you switch apps. The test keeps its timer, marks the gap and saves what it has. The app holds a screen wake lock while a scale is connected.
- After a reload, Chrome may need you to tap **Connect scale** again. Automatic reconnection only works where `navigator.bluetooth.getDevices()` is available.
- The packet rate, smoothing and lag inside the scale have not been verified against the real hardware yet. Check them with **Settings → Debug** using the checklist below.
- The scale's unit nibble for stones (`st`) is unverified. kg is the expected setting.
- Data lives in this browser's storage on this phone. Clearing site data deletes it, so export regularly.
- Audio cues need a tap first (the Start button provides it). Vibration depends on the phone.

## First session with the real scale: checklist

1. **Packet rate**: Settings → Debug. Note the rate (Hz), jitter, longest gap and repeats % with the scale idle and while pulling.
2. **Smoothing or lag**: pull sharply and let go. Check whether the reading rises and falls promptly or trails by ~0.5 s or more. Export the packet log.
3. **Peak accuracy**: hang a known weight (e.g. a 20 kg plate or a weighed bag). Compare the parsed value, and check that Reset then reading near 0 behaves.
4. **Auto-sleep**: leave the scale idle and time how long until readings stop (the chip goes red). Press the button and confirm readings come back without reconnecting.
5. **Full CF test**: run all 24 reps and check the data-quality rating and the per-rep coverage table.
