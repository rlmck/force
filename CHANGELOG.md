# Changelog

`APP_VERSION` (core.js) and `package.json` follow the release. `VERSION` in `site/sw.js` gets a `-n` suffix that is bumped on every deploy.

## 1.26.0 (sw `force-1.26.0-1`)

- **Train, hand by hand**: Train opens with a card for each hand. Tap one to give it strength, rehab or rest, set the load, and press Start. Rehab on one hand and strength on the other run as one session: a 3-6-9 ladder in each 3 min rehab rest, about 14 minutes in all.
- **One hand alone**: strength on just the left or just the right, with 3 min between ladders. It was only "left then right" or both hands before.
- **4-week rehab plan is a switch** on the rehab hand. Your sessions then count towards it and the target moves by itself. If you already have a rehab plan for that hand, Train picks it up.
- The full rehab and max strength pages, with their calendars, and the load test are under "Plans and load test".

## 1.25.2 (sw `force-1.25.2-1`)

- **No page zoom**: pinching or double-tapping no longer zooms the whole app. Pinch still zooms the chart of every reading in an ARC session.

## 1.25.1 (sw `force-1.25.1-1`)

- **Missed pulls pause ARC, not end it**: from three missed in a row the screen counts down, and at five the session pauses until you resume. One pull that counts clears the count, and so does resuming. It used to end the session after ten.

## 1.25.0 (sw `force-1.25.0-1`)

- **Low and close**: the birds now skim the water and the ground (about 2.5 m up on a glide, 8.5 m on target) and thread between trees, boulders and sea stacks in every place, with their shadows below them. The others tuck in where it is tight. Trees are planted clear of the bird and the camera, so nothing blocks the view.
- **Drifting camera**: within each place the view slowly swings round, nearer and further, about 2 minutes there and back. Views are closer to the bird, and change over 14 s.
- **Progress line** at the bottom of the flight: a small bird travels along it, with a dot for each new place and a tick for the hand swap.
- Carrying on after a pause no longer makes the bird drop or the companions jump.

## 1.24.0 (sw `force-1.24.0-1`)

- **ARC keeps every reading**: from Start to the end, on real time, including while paused, with each pause, tare, skipped rest and lost signal logged beside them.
- **Detailed session analysis**, on the result page and in History. "Every reading" charts the whole recording: zoom to 5 min, 1 min or 15 s, drag, pinch, or tap a pull to read it. The load, time pulling, average, peak and readings for whatever stretch is showing are added up underneath. Pulls are found from the force itself, not the planned 7 s. Below that: time at each effort, left against right, first third against last, every pause and dropout, and tables of every pull and every minute.
- **Readings CSV** exports every reading. The old CSV is now "Pulls CSV".
- Older sessions get the same analysis from what they saved, without their pauses.

## 1.23.0 (sw `force-1.23.0-1`)

- **ARC training block**: on the ARC page, choose "Training block" instead of "Single session" for 3 or 4 weeks where the target goes up a little each week. The step starts at about 5 % (0.2 kg on 5 kg) and you can change it. The weeks and their targets show under the weight; tap them to change or end the block. A week needs one session with at least half the pulls counted. Miss a week and the target waits. Single sessions are unchanged and don't touch the block.

## 1.22.3 (sw `force-1.22.3-1`)

- **Lost signal, gentler**: ARC now plays on for 7 s without a reading. If the scale is back within 10 s it carries straight on; after a longer gap it goes back to the last reading and gives a 3, 2, 1. A pull mostly lost to a dropout is no longer a miss.

## 1.22.2 (sw `force-1.22.2-1`)

- **10 s to swap hands** in "Left, then right", from the last pull on one hand to the first on the other. Each hand still gets its full time. Older sessions keep the timing they were done with.

## 1.22.1 (sw `force-1.22.1-1`)

- **Smoother flight**: the live bar and number at the bottom, the bird and the sound now glide between the scale's readings (about 6 a second) instead of stepping. The ground also moves more evenly. Counting still uses the raw readings.
- **Lost signal**: ARC now waits 5 s before it pauses, not 3, and carries on by itself 3 s after the scale comes back. A pause you pressed stays paused.
- **Trees and grass** no longer jump in the wind. Each sways at its own pace, gusts roll across the land, and only what the bird passes is stirred by its pull.
- **Sea and rain**: the glints on the water no longer race sideways where the sea turns into land (the pattern was turning with the sun). New ripples, a lapping beach, and rain that slants the way you fly.
- **Pause** holds your bird and its companions at the height they were.

## 1.22.0 (sw `force-1.22.0-1`)

- **ARC endurance is a flight.** Choose a bird (barn owl, crow, robin, wood pigeon, kingfisher, puffin, red kite or peregrine) and fly from the sea cliffs at first light to a lake at night, through rain, sun, snow and wind. The bird follows the live pull: light, on target or too hard all show, and letting go glides. The camera sweeps to a new view with each place, or about every 5 minutes, and other birds join as you go.
- **Sound for headphones**: wind, waves, rain, birdsong, a slow score, and a soft note that swells with your pull, on top of the pull and release notes. A button turns it off and keeps the notes.
- "No bird, just the gauge" keeps the plain view. The session itself is unchanged: same counting, pause, tare and automatic pause without a signal.

## 1.21.1 (sw `force-1.21.1-1`)

- **ARC setup fits on one screen**, with no scrolling.
- **Left, then right** is now the default: one hand for the full time, then straight onto the other while the first rests, with no rest to set. The page spells out the split and the total ("20 min total. Left 10 min, then right 10 min"). Rest between sets only shows for both hands together.
- **Times are what you chose**: the last rest counts, so 10 minutes is 10 minutes.
- The session warns you on a hand's last pull, then says "Swap".

## 1.21.0 (sw `force-1.21.0-1`)

- **ARC endurance** (Train): long, easy repeaters at a target you set in 0.1 kg steps. Choose the time, pull and rest length, sets and hands; 20 min of 7 s on, 3 s off by default. Runs full screen in landscape with soft pull and rest sounds, can be paused, and pauses itself after 3 s without a reading (the lost time doesn't count as missed, and you can't resume until the scale is back). A pull counts from 60 % of the target. Missed pulls are fine; 10 in a row end the session. Sessions are saved to History with a bar per pull, and export to JSON and CSV. Small Pause and Tare buttons on the session screen. This is the plain version: the game comes next.
- **No more old versions**: the app checks for a new release each time you come back to it and every 2 minutes, then reloads itself into it. It never does this during a session, and asks first if the scale is connected.

## 1.20.0 (sw `force-1.20.0-2`)

- **Scale off**: after 10 s without a reading, the top-right chip stops counting and says "Scale off: turn it on". The Pull screen adds that there is no need to connect again.
- **Force Routes removed**: Ross scrapped the climbing game (21 Dec 2026). `/game/`, its tests and the Portland map tools are gone; the training app is unchanged. Versions 1.7.0 to 1.19.0 below were game releases, kept here as history.

## 1.19.0 (sw `force-1.19.0-1`)

- **Real aerial photos**: the Environment Agency's 2014 vertical aerial photography (25 cm, converted on Ross's laptop with QGIS's GDAL) now colours the island and the crag patches wherever the flight reached: the whole west side, Blacknor, Battleship, Wallsend, Cheyne and the Bill's west side. 1 m textures for every tile, 50 cm close up, 25 cm on the crag patches. The flight stops at about E369, so the far east keeps the shaded satellite colour. Black no-data areas are skipped. Steep faces still get made-up Portland stone, since a top-down photo smears down a wall.

## 1.18.2 (sw `force-1.18.2-1`)

- **No glued-on holds on real rock**: on a Portland climb the hand and footholds are now shallow lips and edges in the same stone as the face, barely proud of it, with chalk marks where hands have been. The next-hold glow is fainter. The made-up crag keeps its coloured holds.

## 1.18.1 (sw `force-1.18.1-1`)

- **Fallen Slab in the right place, at last**: the big fallen slab right on the shore at the foot of the landslip, its face to the sea (SY 67944 71864, a block standing ~16 m proud of the boulders in the LIDAR), placed from Ross's aerial screenshots. Fallen Slab Arête runs up its left edge, about 20 m. Sectors can now set `shift` (metres along the face) and `maxH` (so a line on a boulder doesn't run on up the slope behind it).

## 1.18.0 (sw `force-1.18.0-1`)

- **Climbing as climbers move**: the staged moves are gone. Each hand move is one flowing cycle with overlapping phases: feet step up, the climber stands up over the high foot with the hips coming in, a quick reach on a long arm, then a soft settle back onto straight arms. The pull earns progress and the body follows it smoothly, easing to a stop off target. Arms stay long, bending at the top of a push and when over-gripping. (Movement model: Force Routes: how the climber moves.)
- **Portland rock colours** from a photo of the West Cliffs: beds of pale grey, ochre and the odd dark grey band, with darker water streaks.

## 1.17.0 (sw `force-1.17.0-1`)

- **Committed moves**: the climber no longer glides up the rock. Each move is earned by the pull, then done fast: a beat of loading, a snap of the hand, a latch with a thud, a puff of chalk and a hold flash, and the body swings in under it on a spring. Falling behind (a scramble to the jug) makes the moves quicker.
- **The pull shows in the body**: too light and the hips sag off the rock; too hard and the shoulders hunch and shake; on target the body is tight to the wall.
- **Closer flybys**: a picked crag (and its card) gets a low drone pass along the face past its climbs, about as far out as the cliff is tall, moving on to each sector of an area in turn.

## 1.16.0 (sw `force-1.16.0-1`)

- **Climb the real cliff**: a Portland route is now played on its actual face. The climb's rock follows the 1 m LIDAR face at that line (with fine beds and edges on top), the rest of the island is drawn round it in the same view, and the light comes from where the sun is on the island. The wide shots (getting on, shaking out, topping out) pull back to show the crag. The moves stretch so the route tops out at the real height of the cliff. `?flat=1` plays the old made-up crag.
- **Routes found on the right bit of cliff**: each sector now looks for the tallest band of steep rock near its guidebook spot, not the steepest metre (which could be a sea ledge or a boulder). Blacknor South's climbs are now on the upper cliff, and its 1 m patch was moved to cover it.
- **Portland stone shared**: the island and the climb use one rock shader (`rock.js`) with beds, streaks, patina, lichen and a little relief in the lighting close up, so they match where they meet.
- **Lighter home screen on phones**: the crag cards' little flybys render one card per frame into their own textures, instead of every card every frame.

## 1.15.0 (sw `force-1.15.0-1`)

- **The whole island from 2 m LIDAR**, not just the crags: 23 one-kilometre tiles, streamed with distance (a 2 m mesh is built only for tiles near the camera, 8 m further off, then dropped again to save memory), with skirts to hide cracks between levels. The crags keep their 1 m patches.
- **Fallen Slab in the right place**: the big tilted slab north of Blacknor South (SY 68005 71945), with its own 1 m patch.
- **Sea and light**: waves in the water's normal so the sun glints and the reflection breaks up; cliffs and boulders cast shadows near where the camera looks.

## 1.14.0 (sw `force-1.14.0-1`)

- **Portland from 1 m LIDAR**: the Environment Agency's 1 m terrain and surface models (`tools/portland/build_ea.py`). The island grid now comes from them, and each crag has a 1 m patch of its cliff, undercliff and shore, so detached blocks and boulders are their real shape: Battleship's fin stands off the face with the gully behind it, and the Fallen Slab lies on the shore at Blacknor Beach. Cliff faces get bedded, streaked Portland stone in the shader. The patches drop to half resolution when far off.
- **Areas and sectors**: crags roll up into areas. Blacknor holds Blacknor Beach (Fallen Slab Arête, 3a ★★★, on the real slab) and Blacknor South; the climbs list is grouped by sector.
- **See the climb before you start**: tapping a climb flies to its spot on the rock and draws its line up the face; a Climb button starts it. Climbs sit on the steepest rock at their sector, spread along the face in guidebook order (an approximation until we have each line's real position).

## 1.13.0 (sw `force-1.13.0-1`)

- **A new climber** (`rig3d.js`): a real skeleton with fixed bone lengths and 3D two-bone IK, so arms and legs no longer stretch or fold oddly. Elbows drop and knees frog out to the sides; if a hold is out of reach the body moves up to it on straight arms. Helmet, harness with leg loops and gear, chalk bag, shoes that point into the rock. Footholds sit a bit higher, so the legs bend.
- **The rope no longer glitches**: it runs as straight spans with a little sag between the harness, each clipped draw and the ground, and never through the rock (the old spline could overshoot and loop).
- **Crag cards with their own flybys**: the home screen has a row of crag cards, each with a small live flyby of that crag. Pick one and the background becomes that crag's slow orbit, with its climbs below and the cards still there to switch crag.

## 1.12.0 fix (sw `force-1.12.0-2`)

- Crags can be picked again: the map labels now select on press (they move with the flyby, so a click could land off them), and the home screen has a row of crag buttons as well.

## 1.12.0 (sw `force-1.12.0-1`)

- Force Routes opens on **Portland in 3D**: the real island from the Environment Agency's LIDAR heights, coloured from a cloud-free Copernicus Sentinel-2 pass (July 2024), with the West Cliffs, the quarries, the Verne, Chesil Beach, the harbour walls and the Bill lighthouse. A drone loops the island past the crags; tap a crag and it flies out in front of that cliff.
- **Six real crags with their classic climbs**: The Cuttings, Blacknor South, Cheyne Weares, Battleship, Wallsend South and Coastguard North, six climbs each, with names, grades and stars from the UKC logbook and each crag's access note from the BMC database. Each climb is a one-minute game version made from its grade (`climbFromGrade` in rules.js): harder grades pull more of your max, slabs bring slopers, walls crimps, and from 6b+ the crux is a dyno. All Portland climbs are open from the start.
- No blind or match holds in the Portland climbs or the weekly route.
- `tools/portland/build.py` rebuilds the terrain files in `site/game/portland/` from the open data.

## 1.11.0 (sw `force-1.11.0-1`)

- Force Routes climbs are now **3D**: a pale, bedded limestone sea cliff in afternoon sun, boulders and sea below, a rigged climber with real shadows, quickdraws you clip as you pass the bolts, and a rope down to the belayer.
- **No force band.** Your pull drives the climber: on target they climb through the hold's moves, off target they stall, wobble and lose grip. The only gauge is a ring around the hands: the gold arc is the target, the dot is your pull (left when too light, right when too hard), and the outer arc is grip. "PULL" or "EASE" shows after a moment off target.
- A **chase camera** swoops in at the start, follows the climber, drifts back when you're off target, tightens with flow, goes low and close for dynos, swings out to the side on rests, drops with you in a fall and swings round at the top. Pumped forearms glow and the screen edges redden.
- three.js 0.180 (MIT) is copied into `site/game/vendor/` as plain files, with no npm and no build step. Phones without WebGL get the 2D scene; `?2d=1` forces it. `?sim=1&fail=1` lets the demo climber go after 12 s, to see a fall.

## 1.10.0 (sw `force-1.10.0-1`)

- Force Routes has **flow**: unbroken time in the band builds a streak across holds, up to ×6. The trace and the puck glow amber as it grows, with a chime at each level. Slipping out ends it. It's cosmetic for now and doesn't change the score.
- **Ambience and music** for each crag: wind with gusts, a soft pad chord, and birds by day or chirps at night. A heartbeat speeds up and gets louder as pump rises, the pad brightens with pump, and a quiet tone plays while you're in the band (never on blind or match holds).
- Results count up over the blurred last frame of the climb, and every screen slides in.

## 1.9.0 (sw `force-1.9.0-1`)

- Force Routes looks the part. Each crag has its own scenery: a sky, layered ridges with fog, sun rays, birds and drifting motes. The Quarry is warm evening sandstone, Slate Gully is cold blue dusk, and the weekly route is granite at night. The cliff is painted with facets, bedding, cracks, lichen and light from the sun's side.
- The climber is a rigged figure seen from behind. Hands move one at a time between holds, feet follow onto footholds, arms bend as you pull harder, pumped forearms redden and tremble, and on a jug one hand chalks up and then shakes out. Feet cut loose when grip runs low. A fall is a lead fall onto the last clipped quickdraw, with stretch, bounce and swing.
- There's a camera shake on slips, dynos and falls, a slow-motion "Topped out" banner, and quickdraws that clip as you pass them.
- Portrait is the main layout. The wall gets 56 % of the screen.

## 1.8.0 (sw `force-1.8.0-1`)

- Force Routes has **hold types**: crimp (a narrow band), sloper (a wide band that wanders), blind (the line and your trace vanish after 2 s, so you hold by feel), dyno (burst to a mark and stick it for half a second) and match (repeat what you held on an earlier hold, from memory). Blind and match holds don't drain grip or sound the out-of-band pulse, because that would give the answer away. A new crag, **Slate Gully**, brings them in one route at a time and opens with a star on The Crux.
- A **weekly route**: one generated route of about a minute each ISO week, the same for everyone, with your best kept.
- Every route now lasts about 60 s. `?all=1` unlocks every route for design testing.

## 1.7.0 (sw `force-1.7.0-1`)

- **Force Routes**, a climbing game at `/game/`. Test or enter your max, then climb routes where every hold is a % of it (for example 15 s at 20 %). Stay in the ± 5 % band to keep your grip; drift out and the climber slips, and 3 s out means a fall. Holds can ramp or sway. Pump builds above 35 % of max and recovers on the jugs between holds. Stars on accuracy unlock the next route. A warm-up by feel comes before the max pull. Practice by touch works without the scale, and `?sim=1` plays itself. Grip, pump and star thresholds are game tuning, not physiology, and need checking on the real scale.

## 1.6.0 (sw `force-1.6.0-1`)

- Max strength has a **load test**: one all-out 12 s pull per grip and hand. Your ladder load is the mean force over the last 3 s, rounded down to 0.5 kg (Inferred; `testPct` in Settings, 80–100 %). New blocks and single sessions offer these loads for 60 days.
- **Single sessions** for Max strength and Rehab: set your loads and run one session outside any block. Saved to History, changes no block.

## 1.5.0 (sw `force-1.5.0-1`)

- Max strength is now Steve Bechtel's **3-6-9 ladders**, replacing the book's Beginner, Intermediate and Advanced routines. A ladder is a 3 s, 6 s and 9 s pull with 30 s rests, 3 min between ladders. 4-week block, twice a week: 3, 4, then 5 ladders per grip, then 3 ladders with an extra 12 s pull, then retest. The load stays the same for the block.
- Default grips are open hand, full crimp and half crimp (editable, 1 to 4), left then right or both hands. The suggested load is 75 % of your best Pull (Inferred).
- Timed sets can now have different pull lengths (`works` in the protocol).
- Blocks made with 1.4.0 are marked as the old routine; their sessions stay in History.
- Rehab's optional uninjured-hand set keeps its own numbers (`OTHER_HAND`: 60 % start, ± 1 kg), and uses the ladders' pull check.

## 1.4.0 follow-ups (sw `force-1.4.0-2`)

- Rehab no longer asks for a 0–10 pain rating after each set. "Sharp pain: stop" during a set is the pain signal. A session where every working rep hits the band raises the target; Settings → Rehab drops the two pain rows. Older sessions keep their ratings.
- Rehab: in each 3 min rest after a working set you can do one optional strength set with your uninjured hand (7 × 7 s / 3 s, about 70 s). Its target starts at 60 % of that hand's max (from the block or the latest Pull), and goes up 1 kg when every rep is at target, down 1 kg under half (Max strength's rules). Saved with the session, shown in History and the CSV.
- The Android back button goes up a level (e.g. CF test → Train → Pull, a History detail → History) instead of retracing every screen. On Pull it leaves the app. Back from the CF signal check returns to the details.

## 1.4.0 (sw `force-1.4.0-1`)

- New mode: **Max strength**, under Train. It runs the hangboard strength routines from *The Rock Climber's Training Manual* (p. 115–127) on the scale: Beginner (1 set of 6 × 10 s / 5 s), Intermediate (7 then 6 reps of 7 s / 3 s) or Advanced (7, 6, 5 reps), each set one step heavier, 3 min between sets.
- A block has 1 to 4 grips with a baseline per hand, left then right back to back (or both hands), and 5 to 12 sessions one every 3rd day. The scale checks each rep; a grip that gets every rep done goes up next session (p. 115).
- One-hand steps (+2 kg per set, +1 kg per session), the starting % of Pull max, and when a rep counts are Inferred and editable in Settings → Max strength.
- History lists strength sessions with per-set traces; JSON and CSV export include them. `tools/sim-strength.mjs` runs a headless session (also in CI).

## 1.3.0 tidy-up (sw `force-1.3.0-2`)

- Bottom bar is down to four tabs: Pull, Train, History, Settings. Train lists Finger warm-up, Critical force test and Finger rehab, and each of those screens has a "‹ Train" link back.
- Settings groups collapse. Only General starts open; each group shows a one-line summary of what is inside.
- Pull screen: no "Who's pulling" field, and the gauge scales with screen height so the gauge, hand toggle, Reset and hint fit without scrolling. This session's pulls are below.
- Rehab and warm-up running screens: the "Now" text ("Pull a little harder", "Too hard: ease off") and the cue line have fixed space, so the gauge panel no longer moves when you go out of the band.

## 1.3.0 (sw `force-1.3.0-1`)

- **Warm-up tab**: a guided finger warm-up for anyone, no known max needed. Pick half crimp or 3 finger drag on a 20 mm edge, then 7 short pulls (5 s on, 30 s rest) from easy to strong but controlled. From pull 3 the gauge shows a target based on your earlier pulls. Ends with a rough max for today. Nothing is saved yet.
- Settings are grouped by mode: General, Warm-up, Pull, Critical Force, Rehab, Scale.
- The simulator is no longer in Settings or on the Setup screen. Developers open the app with `?sim=1` (`?sim=0` to turn it off).
- `tools/sim-warmup.mjs` and `test/warmup.test.mjs`.

## 1.2.0 (sw `force-1.2.0-1`)

- Rehab is simpler. A new block needs only the injured hand and a starting target (the rest is under "More details"). No "I understand" step.
- Rehab sessions: the pre-session check, target step, warm-up checklist and cool-down checklist are replaced by one info page with "Don't show this next time" (also under ⓘ and in Settings → Rehab). Between sets you only rate pain; hits come from the data. The last set goes straight to Save.
- Rehab target can be raised as well as lowered, right on the block page.
- Rehab schedule: one session every 3rd day (2 rest days), 10 sessions over 28 days (was every 4th day, 7 sessions).
- Fixed the hard-coded "of 7" on the Rehab home list.

## Unreleased before 1.2.0 (sw `force-1.1.0-2`)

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
