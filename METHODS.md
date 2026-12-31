# Analysis methods

All of the maths is in `site/js/core.js`. It is pure functions with Node tests in `test/`. Times are in seconds from `performance.now()`, and forces are in kg after software tare.

## Warm-up

The Warm-up tab is a guided finger warm-up on a 20 mm edge, in half crimp or 3 finger drag. It needs no known max: the scale works out the user's level from the pulls already done. Nothing is saved to History yet. Every number below is **Inferred** (a judgement call, not from a paper or the book) and lives in the frozen `WARMUP_DEFAULTS`; pull and rest length can be changed in Settings → Warm-up (`WARMUP_INFERRED`).

| Rule | Value |
|---|---|
| Pulls | **7**: 6 ramp pulls, then a final pull |
| Timing | **5 s** pull, **30 s** rest (Settings: 3–7 s and 15–60 s), after a 5 s countdown |
| Effort per pull, % of today's max (≈ effort out of 10) | 40, 50, 60, 70, 80, 85, 90. Never all-out |
| Words | ≤ 45 % Easy, ≤ 65 % Moderate, ≤ 80 % Firm, above that Strong, controlled |
| Target | None for pulls 1 and 2 (by feel). From pull 3: effort × the **median** of (peak ÷ effort) over the pulls so far. The median keeps one odd pull from moving the target much |
| Band on the gauge | Target ± **10 %**. Above target + **15 %** the screen says "Ease off" and the pull is flagged |
| Peak per pull | `analyzeRep` with the warm-up protocol (cue − 0.5 s to end + 1 s). Under **1 kg** counts as not pulled |
| Rough max | Last pull's peak ÷ 0.90. Shown only if the last pull was done. It is a guide for the day, not a test result |

The rough max assumes effort out of 10 tracks % of max roughly linearly. People misjudge effort, so the app labels it an estimate and points to the Pull screen for a real number.

## Pull detection (Pull screen)

A pull starts when force goes above the **pull threshold** (default 5 kg, set in Settings). It ends when force drops to `max(1 kg, 35 % of threshold)`. Pulls shorter than 0.25 s are ignored. The logged value is the peak.

Asymmetry = (stronger − weaker) / stronger, using each person's best left and best right in the session.

## CF test timeline

- 24 reps, each a 7 s pull followed by a 3 s rest: 240 s in total, starting after a 5 s countdown.
- Rep *i* (counting from 0) has its pull window at `[10i, 10i + 7]`.

## Per-contraction metrics

Each rep is analysed over `[start − 0.5 s, end + 1.0 s]`, which allows for reaction time and scale lag.

- **Peak**: the highest sample in that window.
- **Contraction**: from the first to the last crossing of `max(2 kg, 25 % of the rep's peak)`. Crossing times are linearly interpolated.
- **Mean force**: ∫F dt over the contraction ÷ its duration, using the trapezoidal rule on real timestamps.
- **Impulse**: ∫F dt over the window.

## CF (defaults from Giles et al. 2021)

- **End-test force** = the average of each contraction's **mean** force over the **last 6** reps.
- **CF** = end-test force × **correction factor**. The default is 100 %, meaning no correction.
- All three choices can be changed in Settings: end reps (3–12), mean or peak force, and correction factor (50–100 %). The results screen always prints the definition it used.
- **Outlier guard**: Giles et al. used a 1-SD inclusion rule to remove slipped or regripped contractions. Force uses a robust version of it. An end rep is dropped only if it is more than 1 SD from the end-rep mean **and** more than 15 % from their median.
- **Lowest end rep** is also shown. It is the minimum of the included end reps, a conservative figure in the spirit of Baláš et al. (2024).
- No CF is reported if the test is incomplete, or if fewer than `max(2, ⌈N/2⌉)` end reps are usable.

## W′

W′ = Σ over reps of ∫ max(F(t) − CF, 0) dt over each rep's analysis window, in kg·s.

F is treated as piecewise linear between the real, irregular timestamps. Segments that cross CF are split at the exact crossing point, so a linear ramp is integrated exactly. The analytic cases in the tests are a ramp (11.25 kg·s), a sine (20 kg·s) and a 24-rep square wave (1680 kg·s).

## Data quality

| Rule | Value |
|---|---|
| Coverage of a rep | Fraction of the 7 s pull window spanned by consecutive samples ≤ **400 ms** apart. The limit widens to 2.5 × the test's median packet interval if the scale is naturally slower. |
| Usable rep | Coverage ≥ **60 %**, longest gap ≤ **1.5 s**, and ≥ 3 samples in the window |
| Effective sample rate | Samples ÷ time span (shown on the results screen) |
| **Good** | All end reps usable, ≤ 2 patchy reps overall, mean coverage ≥ 85 % |
| **Fair** | CF computed, but some reps were left out or coverage was lower |
| **Poor** | Test incomplete, or too few usable end reps. No CF is shown. |

## Protocol checks (warnings only)

- **Not resting**: median force between `end + 1 s` and the next pull is above `max(3 kg, 12 % of the rep-1 peak)`.
- **Late start**: contraction onset is more than 1.5 s after the pull cue.
- **Early end**: contraction ends more than 1 s before the rest cue.
- **Pacing**: the mean of the first 3 reps is less than 15 % above the end-test force. The test may not have been all-out.
- **Incomplete or aborted**: fewer than 24 reps.
- **No pull** on a rep, or **patchy signal**.

## ARC

Long, easy repeaters for local endurance (ARC: aerobic restoration and capillarity), at a light load for as long as you choose. Every number is the user's choice or **Inferred**, and lives in the frozen `ARC_DEFAULTS`. Limits are in `ARC_LIMITS`.

| Rule | Value |
|---|---|
| Set | **20 min** of **7 s** pull, **3 s** rest at **5 kg** by default, after a 5 s countdown. Time 1–60 min, pull 3–30 s, rest 2–30 s, target 0.5–80 kg in 0.1 kg steps |
| Pulls per set | Time ÷ (pull + rest), rounded down. A set lasts exactly the chosen time, last rest included, so the last rest is stretched when the numbers don't divide evenly |
| Hands | Left, then right by default: the left does the full time, then the right starts while the left rests, so 10 min per hand is 20 min in total. **10 s** to swap (`swapRest`), from the last pull on one hand to the first on the other, with the normal rest inside it (Ross). Or swap each pull (the time is shared), or both together |
| Sets | 1–6 (per hand for left, then right). No rest between sets when the hands swap, because one rests while the other works. Both together: 3 min between (0:30–10:00) |
| A pull counts | Force at or above **60 %** of the target (`countPct`) for at least **50 %** of the pull (`holdPct`), from time in band on real timestamps. Pulling harder than the target still counts |
| "Ease off" | Shown above **130 %** of the target (`heavyPct`). Nothing else happens |
| Missed pulls | Allowed. After **3 in a row** (`missWarn`) the screen counts down, and **5 in a row** (`missLimit`) pause the session until you resume, which starts the count again. One pull that counts clears it too. A pull lost to the signal is not a miss |
| Judging | Live, 0.4 s after the pull ends, so the last readings are in. The scale sends about 6 readings a second, sometimes down to 5.5 (Ross, on the real scale). Half of a 7 s pull is then about 19 readings, so a late start or a lost reading doesn't cost the pull |

The session can be paused, and it pauses itself if the app is hidden or no reading arrives for **7 s** (the real scale often drops out for a few seconds and comes back, and shorter limits broke up sessions). If readings return within **10 s** of the last one, it carries straight on. After a longer gap it goes back to the last reading and carries on after a 3 s lead-in. Silence is never judged as a missed pull: judging waits for the next reading, a gap inside a pull is bridged between the readings either side, and a pull with more than half its time in gaps longer than 1 s (`arcSilent`) is neither counted nor a miss. Any other pause waits for Resume. **Tare** zeroes the scale at any point except while loaded in a pull. Session time stops while paused, so samples stay on one timeline. `analyzeArc` re-derives every result from the raw samples, running `analyzeRep` on each pull. Average pull is the mean of the pulls' mean force, weighted by time. The bird, camera, weather and sound only show the live force (`arcFlight`: height in proportion to the pull up to the target, flattening off above it). They never change what counts. Sessions saved by 1.21.0 keep that release's timing (no last rest, 30 s to change hands), which their saved `switchRest` marks.

### Training block

Optional: the same session, with a target that goes up a little each week (progressive overload, Ross, Dec 2026). The numbers are in `ARC_BLOCK`. Those marked **Inferred** are judgement calls, not from a published ARC programme.

| Rule | Value | Source |
|---|---|---|
| Length | **4 weeks**, or 3 | Ross |
| Weekly step | The same number of kg each week: **5 %** of the first week's target, rounded down to 0.1 kg (at least 0.1). 5 kg gives 5.0, 5.2, 5.4, 5.6. Editable, 0.1–5 kg | **Inferred** |
| Week | 7 days from the week's first day (`arcBlockAt`) | **Inferred** |
| Missed week | The target waits. A week only ends once it has a session, and after a gap its 7 days start again from that session | **Inferred** |
| Session that counts | At least **50 %** of the planned pulls counted (`donePct`) | **Inferred** |
| Changing the target | Moves every week of the block by the same amount | **Inferred** |

Checked against *The Rock Climber's Training Manual* (30 Dec 2026), which describes ARC as continuous climbing, not pulls on a scale:

- A base-fitness phase lasts 2 to 4 weeks (p. 102), which fits a 3 or 4 week block.
- Intensity is expected to rise slightly over the phase, slowly but steadily (p. 99). No figure is given, so the 5 % step stays Inferred.
- Its novice plan mostly adds time: 2 × 20 min in the first week up to 3 × 30 min in the fourth (p. 101). This block adds weight instead, as Ross asked.
- It gives no rule for a missed week or for how much of an ARC session must be done. Its hangboard rule is stricter than `donePct`: add weight once every rep of every set is done (p. 115).

Only the target changes. Time, pull, rest and hands stay as you last set them. A single session can be done at any time and doesn't touch the block. The next block is offered from the last week's target.

### Detailed analysis

`analyzeArcRecording` works on every reading in real time, not on the planned pull windows. It never changes what counts. All thresholds are **Inferred** and live in the frozen `ARC_ANALYSIS`.

| Rule | Value |
|---|---|
| Recording | Every reading from Start to the end, pauses included. Force is after tare; each tare is logged with its new zero |
| Load | ∫ F dt over the readings (trapezoidal, real timestamps, never below zero), in kg·s. 5 kg for 10 s is 50 kg·s |
| Lost signal | More than **1 s** between readings (`gap`). Nothing is filled in: that time adds no load and no pulling time, and is reported |
| Pulling | Force above **20 %** of the target (`onPct`), and at least **0.5 kg** (`onMin`), or half the target if that is less |
| A pull | From the force rising through that level to it falling back, at least **0.5 s** (`minPull`), whenever it happened. A dropout under **3 s** (`bridge`), and shorter than the rest, with a loaded reading either side stays one pull; a longer one cuts it |
| Hand | From the planned pull whose middle is nearest on the session clock. None while paused, unless both hands are used |
| Average | Load ÷ time with a signal. A pull's own average includes the load-in and letting go |
| Wobble | SD ÷ mean of the readings, leaving out the first 1 s and last 0.5 s. Needs 5 readings |
| Effort levels | Time from the pulling level to **60, 90, 110, 130 %** of the target, and over |
| First and last third | Average over the first and last third of each hand's pulls, with at least 2 pulls in each |

Totals cover the whole recording, so a pull made while paused is in them, and is marked as such. Sessions from before 1.24.0 use their saved `samples`, with pauses cut out.

## Max strength

The Max strength mode runs Steve Bechtel's 3-6-9 ladders on the scale, as described at <https://strengthclimbing.com/steve-bechtels-3-6-9-ladders/> (Ross's choice, Dec 2026; it replaced the book's hangboard routines from 1.4.0). Rows marked **Inferred** are judgement calls, mostly where hangs on a hangboard had to be adapted to pulling on a scale. Every number is in `STRENGTH_DEFAULTS`; the editable ones are in `STRENGTH_INFERRED` (Settings → Max strength), and each session saves the values it used.

### The method

| Rule | Value | Source |
|---|---|---|
| One ladder | Pulls of **3 s, 6 s, 9 s** | the article |
| Rest between pulls | **30 s** (setting, 10–60 s) | the article: 10–60 s, 30 s in its example |
| Rest between ladders | **3 min** | the article: 3–5 min |
| Ladders per grip | Week 1: **3**, week 2: **4**, week 3: **5**, week 4: **3**, each with an extra **12 s** pull after the 9 s | the article |
| Order | All ladders on one grip before the next. Default grips: open hand, full crimp, half crimp (editable, 1 to 4) | the article |
| Frequency | Twice a week for 4 weeks: 8 sessions, alternating 3 and 4 days apart | the article (twice a week); the 3/4-day pattern is **Inferred** |
| Load | Fixed for the block: add ladders before adding weight. A load you could hold for about 10 to 12 s when fresh | the article |
| After week 4 | Retest each grip, then start the next block with new loads | the article |

Week = session pair: sessions 1–2 are week 1, and so on. A missed day re-plans the rest of the block from today (`planSessions`, with `spacingDays` = [3, 4]).

### Adapting it to the scale

| Rule | Value | Source |
|---|---|---|
| Hands | Left then right, back to back, or both hands | **Inferred**. The article doesn't say |
| Rest between left and right | Half of (3 min − the next ladder's length), at least **45 s** (30–120) | **Inferred**, so each hand gets about 3 min between its own ladders |
| Suggested load | **75 %** of the best Pull of that hand in the last 30 days, rounded down to 0.5 kg (50–90 %) | **Inferred**. The article: a load you can hold for 10–12 s; it cites a 8–12 s max hang as 65–75 % intensity |
| "At target" | force ≥ target − **5 %** (0–10 %). Going over is fine; no overshoot tone | **Inferred** |
| Pull done | At target for ≥ **70 %** of the pull (40–90 %), not counting the first **1 s** (a third of the pull for the 3 s pull) to load up | **Inferred** |
| Patchy pull | Done if the median reading after the load-up is at target, so a signal gap is not a failed pull | **Inferred** |

Each pull also goes through `analyzeRep` for peak, mean, coverage and gaps. A ladder is a protocol with per-pull lengths (`works: [3, 6, 9]`); `repWindow`, `phaseAt` and `totalDuration` handle both kinds.

### Load test (Inferred)

The article's load is one you could hold for about 10–12 s when fresh. A short max pull overstates that, so Max strength has its own test (`strengthTestPlan`, `analyzeLoadTest`):

| Rule | Value | Source |
|---|---|---|
| Test pull | One all-out **12 s** pull per grip and hand (`STRENGTH_TEST.work`), same order and rests as a session | **Inferred**, from the article's 10–12 s |
| Hold | Mean force over the **last 3 s** of the pull window (`STRENGTH_TEST.tail`), trapezoid on real timestamps | **Inferred**: what you could still hold at 9–12 s |
| Load | **100 %** of the hold (`testPct`, 80–100 %), rounded down to 0.5 kg | **Inferred** |
| Valid | ≥ 60 % coverage of the last 3 s and a hold of at least 1 kg | Data quality rules |

Test results are saved as `strength-test` records. The new block and single session forms offer the latest test load per grip and hand from the last 60 days, before falling back to `startPct` of the Pull max.

### Single session

A single session runs one session's ladders (choose 3, 4 or 5 ladders, or 3 with the 12 s pull) at loads you set, outside any block. It is saved to History with `single: true` and changes no block.

The app does not change the load during the block. Each session logs pulls done per grip and hand. The load can be changed on the block page before a session; the change is kept for the rest of the block. A session counts if at least one pull was done.

## Hand by hand

Train gives each hand strength, rehab or rest, and `handsPlan` in `core.js` makes one session of it. Everything here is **Inferred**: it combines the Max strength and Rehab protocols without changing the sets of either.

- **Rehab on one hand, strength on the other**: the usual rehab warm-up set and working sets, with one 3-6-9 ladder (3, 6 and 9 s, 30 s between pulls, 78 s in all) on the other hand after each working set. The ladder fits inside the injured hand's 3 min rest. Each hand has its own rest clock (3 min after a working set or a ladder), so neither rest is cut short. Ladders beyond the three rehab sets come at the end, 3 min apart. About 14 minutes with 3 ladders.
- **Strength only**: ladders on one hand with 3 min between them, or left then right with the shared rest used in Max strength. When one hand has more ladders, the extra ones are 3 min apart.
- **Rehab is one hand at a time.** Choosing it for the second hand sets the first to rest.
- **Ladders**: 3 to 5 on one grip (the range of weeks 1 to 3 of the strength block). The load stays as set. It starts from the latest load test for that grip and hand, else the Pull max rule in Max strength, else 10 kg.
- **First rehab target**: the plan's own target, else 20 % of the other hand's best pull in the last 30 days, else 2 kg.
- **4-week plan**: with it on, sessions count towards that hand's newest unfinished rehab block, or start one. Progression, spacing and the pause after repeated sharp pain are the Rehab rules below. Without it the session is a single one. When a block ends the switch goes off.
- **Sharp pain** ends the whole session, the other hand's ladders included.
- These ladders don't count towards a max strength block, and don't use the "+ 1 kg" rule in Rehab, 5a. That rule still applies to sessions started from a rehab block's own page.

## Rehab

The Rehab tab runs stage 4 ("progressive rehab") of the five-stage rehab in *The Rock Climber's Training Manual* (Anderson). Page numbers are the book's. Rows marked **Inferred** are judgement calls, not from the book; they can be changed in Settings → Rehab, and each session saves the values it used. Every number is in the frozen `REHAB_DEFAULTS` object in `core.js`.

This is not medical advice or a diagnosis. The app shows the book's safety notes on the info page before each session (which the user can hide) and always under the ⓘ button.

### Context

- Stage 1 is at least 1, and generally no more than 4, weeks of rest (p. 181). Start rehab only once major swelling has gone and basic range of movement is back (p. 182). The form warns if the rest entered is under 1 week.
- The model is the book's A2 pulley example: 2 weeks' complete rest, then 4 weeks of conservative, progressive hangboarding starting at half the normal starting load, with an extra rest day each week (p. 182).

### Schedule

| Rule | Value | Source |
|---|---|---|
| Sessions | 10 over 28 days, day 1, 4, 7 … 28 | 4 weeks from p. 182; the count follows from the spacing |
| Spacing | Every 3rd day: 2 full rest days between sessions | **User's choice** (Dec 2026). The book's A2 example adds a third rest day (p. 182); 2 is the normal hangboard rule (p. 126) |
| Rest days | No other finger training. Light aerobic exercise is fine | p. 126 |

`rehabSchedule(startDate)` gives the 10 planned dates. `rehabPlan()` re-plans the pending sessions from the last one done. A planned day that has passed is shown as missed and the next session moves to today. Starting before 2 full rest days have passed shows a warning, but is allowed.

### Each session

1. **Info page** (one screen, with "Don't show this next time"; also under the ⓘ button and toggled in Settings → Rehab). It lists: don't train today with swelling, sharp pain, reduced range of movement, or aches that lasted many hours after the last session (p. 77, 177); the warm-up (warm the finger with light exercise, heat pad or warm water, move it through its pain-free range, very light stretching, p. 182; optional H-tape, p. 180); grip and loading notes; the cool-down; and the safety notes. Nothing is ticked or answered; the user is trusted to read it.
2. **Target**: set on the block page with a stepper, suggested by the progression below and adjustable up or down.
3. **Warm-up set**: 1 × 3 reps at **50 %** of today's target (**Inferred**, from the first grip being a warm-up, p. 118), followed by 60 s rest (**Inferred**).
4. **Working sets**: **3 × 6 reps of 10 s pull / 5 s rest**, 3 min between sets. 10 s on / 5 s off and 6 reps per set are the beginner hangboard routine (p. 118–119); rehab uses more reps than normal training (p. 182); 18 reps sits inside the book's 15–20 range (p. 111). Injured hand only (**Inferred**). Avoid the closed crimp (p. 116) and holds that twist the fingers (p. 116–117).
5. **After each working set**: nothing to enter. Whether all reps hit the target comes from the data. The "Sharp pain: stop" button during a set ends that set and skips the remaining sets (p. 176). (Before 1.4.0-2 the app asked for pain 0–10 after each working set; Ross asked to remove it. Those older ratings are still used when re-deriving old sessions.)
5a. **Uninjured hand (optional, Inferred)**: in each 3 min rest after a working set, one strength set on the other hand: **7 × 7 s pull / 3 s rest** (about 70 s), the first set of the book's intermediate and advanced hangboard routines (p. 120–122). Alternating hands with the rest shared follows the book's one-arm pattern (p. 148). The other hand gets about 1:50 before the injured hand's next set, which still gets its full 3 min. Target: `block.otherTarget`, else **60 %** (`OTHER_HAND.startPct`) of that hand's max (the block's uninjured max, else its best pull in the latest Pull session), else 10 kg; it can be changed on the rest screen. A rep counts by Max strength's pull check (`analyzeStrengthSet`: at target − 5 % for ≥ 70 % of the pull after a 1 s load-up; harder is fine; editable in Settings → Max strength). After the session (`otherHandNext`): every rep done → **+ 1 kg** (`OTHER_HAND.raise`); fewer than 50 % (`OTHER_HAND.dropPct`) → **− 1 kg**; otherwise repeat. Other-hand sets don't affect the rehab progression.
6. **Cool-down** (shown on the result screen, not ticked): ice the finger (p. 181) and repeat the range-of-movement exercises (p. 182).

The rest timer between sets can only be skipped by holding a button. The signal check, re-zero before each set, wake lock and "don't leave while running" guard are the same as the CF test.

### Single session

A single rehab session runs the same warm-up set and working sets at a target you set, outside any block (`single: true`). Pain stops and per-rep checks apply as usual, but nothing is logged to a block and the progression (`nextTarget`) is not run. The optional uninjured-hand set works the same, but its next target is not saved.

### Live guidance and per-rep metrics

- The gauge shows the target and a band of **± 10 %** (**Inferred**).
- Load slowly, with no jerky or sudden moves (p. 115). Going above target **+ 20 %** (**Inferred**) during a pull plays a warning tone and flags the rep as "overshoot". Only the 10 s pull window is checked, both live and in the saved analysis, so a spike after the rest cue doesn't count.
- Each rep goes through the same `analyzeRep` as the CF test, with the protocol `{ reps: 6, work: 10, rest: 5 }`: peak, **mean force over the contraction**, coverage and gaps. The "active" floor is lowered for small targets (`min(2 kg, 40 % of target)`).
- **Time in band** = share of the 10 s pull window with force inside the band, F piecewise linear between real timestamps (exact per segment).
- A rep **hits** the target when time in band ≥ **60 %** (**Inferred**). Time in band is used rather than the contraction mean, because the slow load-in the book asks for pulls the mean down.

### Loads

**Starting target**, rounded down to 0.5 kg:

1. With a pre-injury baseline for this grip and hand (the load for a normal 6 × 10 s set): **50 %** of it (p. 182).
2. Otherwise **20 % of the uninjured hand's max** pull on the same grip (**Inferred**). The book only says "extremely low load (perhaps just the weight of the limb)" (p. 182) and "start too light rather than too heavy" (p. 115). The max can be measured with the Pull screen ("Measure now") or typed in.
3. Otherwise the user sets it.

The target can be changed either way before each session. Raising it shows a caution (p. 183). The session saves both the target used and the suggested one.

**Progression after each session** (`nextTarget`, **Inferred**, built on the book's rules):

| Result | Next target |
|---|---|
| All 18 working reps hit, and no sharp pain (older sessions with a rating: max pain ≤ 2/10; mild discomfort just past comfort is the aim, p. 182) | **+ 1 kg** (setting, 0.5–2.5 kg; the book's training step is 2.5 kg, p. 115, but rehab uses vastly reduced loads, p. 180) |
| Reps missed (older sessions: or pain 3–4) | Repeat |
| Sharp pain (older sessions: or pain ≥ 5) | Drop one step, and show the warning signs |
| Two drops in a row | Stop message: "Pause the programme. Rest, and get the finger assessed by a sports physio or hand specialist before continuing." |

Listen to your body to decide the load and when to raise it (p. 181). Going slightly too hard usually costs weeks (p. 183).

A session counts toward the block if at least one rep of a working set was done, or if it ended with sharp pain (or, in older sessions, pain ≥ 5). Aborted sessions with no working reps (including a working set aborted in its countdown), and sessions interrupted by the app closing, are saved but don't count.

### End of block

- Target and reps per session, and the last target as a % of the uninjured hand's max when known. In the book's example, after two 4-week rounds the finger tested at about 80 % of its previous strength (p. 182). The app does not prompt a max test of the injured finger.
- If progress stalls: a few weeks of moderate climbing (if safe), then another round. Severe injuries may need 3 or more rounds over several months (p. 182–183). The book's example: 3 weeks off, another 4-week round, a month of moderate climbing, then a third round; 6 months in all (p. 182).
- Stage 5 is a return to normal training at reduced volume. Mild swelling after hard sessions is normal; keep icing and doing range-of-movement work (p. 183).

## References

- Giles D, Hartley C, Maslen H, et al. *An all-out test to determine finger flexor critical force in rock climbers.* Int J Sports Physiol Perform. 2021;16(7):942–949. doi:10.1123/ijspp.2020-0637. Author copy: <https://eprints.glos.ac.uk/8771>
- Giles D, et al. *The determination of finger-flexor critical force in rock climbers.* Int J Sports Physiol Perform. 2019. <https://eprints.glos.ac.uk/6380/>
- Baláš J, Gajdošík J, Javorský T, Berta P, Feldmann A. *Measuring critical force in sport climbers: a validation study of the 4 min all-out test on finger flexors.* Eur J Appl Physiol. 2024;124:2787–2798. <https://link.springer.com/article/10.1007/s00421-024-05490-7>
- Anderson M, Anderson M. *The Rock Climber's Training Manual: A Guide to Continuous Climbing Improvement.* Fixed Pin Publishing, 2014. Page numbers as cited in the Rehab section.
