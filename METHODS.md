# Analysis methods

All of the maths is in `site/js/core.js`. It is pure functions with Node tests in `test/`. Times are in seconds from `performance.now()`, and forces are in kg after software tare.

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

## References

- Giles D, Hartley C, Maslen H, et al. *An all-out test to determine finger flexor critical force in rock climbers.* Int J Sports Physiol Perform. 2021;16(7):942–949. doi:10.1123/ijspp.2020-0637. Author copy: <https://eprints.glos.ac.uk/8771>
- Giles D, et al. *The determination of finger-flexor critical force in rock climbers.* Int J Sports Physiol Perform. 2019. <https://eprints.glos.ac.uk/6380/>
- Baláš J, Gajdošík J, Javorský T, Berta P, Feldmann A. *Measuring critical force in sport climbers: a validation study of the 4 min all-out test on finger flexors.* Eur J Appl Physiol. 2024;124:2787–2798. <https://link.springer.com/article/10.1007/s00421-024-05490-7>
