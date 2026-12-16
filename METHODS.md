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

## Max strength

The Max strength mode runs the hangboard strength routines in *The Rock Climber's Training Manual* (Anderson, ch. 6) on the scale. Page numbers are the book's, as summarised in Ross's climbing wiki. Rows marked **Inferred** are judgement calls, mostly where the book's two-hand hangs with added weight had to be adapted to pulling on a scale. They live in `STRENGTH_DEFAULTS`, can be changed in Settings → Max strength (`STRENGTH_INFERRED`), and each session saves the values it used.

### Routines

| Routine | Sets per grip | Reps | Pull / rest | Load per set | Source |
|---|---|---|---|---|---|
| Beginner | 1 | 6 | 10 s / 5 s | baseline | p. 118–119 |
| Intermediate | 2 | 7, 6 | 7 s / 3 s | baseline, + 1 step | p. 120–121 |
| Advanced | 3 | 7, 6, 5 | 7 s / 3 s | baseline, + 1 step, + 2 steps | p. 121–122 |

- 3 min between sets and between grips (p. 118, 121, 122). All sets of one grip before the next (p. 121).
- Who each is for: beginner is new to hangboarding (p. 118); intermediate has a year of focused training or climbs 5.12 (p. 121); advanced has 2+ years of hangboarding or climbs 5.13 (p. 121). Shown on the form, not enforced.
- Baseline is the first set's target. In the book it is the load at which you fail at the end of the last set (p. 121), set by trial and error per grip, starting too light (p. 115).
- Max-recruitment (5 s / 5 s, p. 148–149) is a power-phase routine and is not included.

### Hands, steps and grips

| Rule | Value | Source |
|---|---|---|
| Both hands: step between sets | **4.5 kg** | p. 115 (10 lb) |
| Both hands: raise per session | **2.5 kg** | p. 115 (5 lb) |
| One hand at a time: left then right back to back | Each set is done left, then right | **Inferred**. The book only has one-arm hangs in max-recruitment (p. 148) |
| One hand: step between sets | **2 kg** (1–4.5) | **Inferred**: about half the two-hand step, as in the book's one-arm loads (p. 148) |
| One hand: raise per session | **1 kg** (0.5–2.5) | **Inferred**: about half the two-hand raise |
| Rest between left and right | Half of (3 min − the next set's length), at least **45 s** (30–120) | Arithmetic from the book's one-arm example, where each hand gets about 3 min between its own sets (p. 148: 1:05 + 0:45 + 1:15) |
| Grips per block | 1 to 4, each with its own baseline per hand | Book: 8–10 / 5–6 / 6–7 grips (p. 115–116). The cap is **Inferred**, for session length on one scale |

Targets are rounded to 0.5 kg.

### Live guidance and per-rep check

- The gauge shows the target. Going over it is fine; there is no overshoot tone.
- "At target" means force ≥ target − **5 %** (**Inferred**, 0–10 %).
- A rep is **done** when force was at target for ≥ **60 %** of the pull window (**Inferred**, 40–90 %), measured with `timeInBand` (time, not the mean, so a smooth load-in, p. 115, is not punished). A patchy rep (signal gaps, see Data quality) is done if the median reading from 1 s into the pull is at target, so a gap is not a failed rep.
- Each rep also goes through `analyzeRep` for peak, mean, coverage and gaps, as in the CF test.
- Between sets the app shows the book's effort guide: set 1 about 80 %, set 2 hard at the end, set 3 full effort with the last 2 reps in doubt (p. 118).

### Schedule and progression

| Rule | Value | Source |
|---|---|---|
| Spacing | One session every 3rd day (2 full rest days) | p. 126 |
| Sessions per block | 5–12, default 6 (beginner) or 8 | 5–10 a phase; 5–7 for less-trained, at least 8 for experienced climbers (p. 127) |
| Every rep of every set of a grip done (per hand) | **Raise** each set of that grip by the raise above | p. 115 |
| Fewer than **50 %** of the planned reps done on a grip | **Drop** one raise step | **Inferred** (0–80 %). The book: adjust the load so each session reaches the same effort (p. 118) |
| Otherwise | **Repeat** | |
| Grip or hand not started (session ended early) | Same target | |
| First baseline suggestion | **60 %** of the best Pull of that hand in the last 30 days, rounded down to 0.5 kg | **Inferred** (40–80 %). The book: trial and error, start too light (p. 115) |
| Next block | Starts from the first block's starting baselines | Go back to near baseline at the start of each strength phase (p. 115) |

Missed days re-plan the rest of the block from today, as in rehab (`planSessions`). A session counts if at least one rep was done. The baselines can be changed on the block page before each session.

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
5a. **Uninjured hand (optional, Inferred)**: in each 3 min rest after a working set, one strength set on the other hand: **7 × 7 s pull / 3 s rest** (about 70 s), the first set of the book's intermediate and advanced hangboard routines (p. 120–122). Alternating hands with the rest shared follows the book's one-arm pattern (p. 148). The other hand gets about 1:50 before the injured hand's next set, which still gets its full 3 min. Target: `block.otherTarget`, else **60 %** (Max strength's `startPct`) of that hand's max (the block's uninjured max, else its best pull in the latest Pull session), else 10 kg; it can be changed on the rest screen. A rep counts when force is at target − 5 % for ≥ 60 % of the pull (`analyzeStrengthSet`; harder is fine). After the session (`otherHandNext`): every rep done → **+ 1 kg** (`handRaise`); fewer than 50 % (`dropPct`) → **− 1 kg**; otherwise repeat. All from Settings → Max strength. Other-hand sets don't affect the rehab progression.
6. **Cool-down** (shown on the result screen, not ticked): ice the finger (p. 181) and repeat the range-of-movement exercises (p. 182).

The rest timer between sets can only be skipped by holding a button. The signal check, re-zero before each set, wake lock and "don't leave while running" guard are the same as the CF test.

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
