# Backlog

Known issues, open questions and checks still to do. Newest at the top of each section. Remove an item once it's fixed, and note the fix in CHANGELOG.md.

## Bugs (from the rehab review, 1 Dec 2026)

1. **Only the first missed day is recorded.** `rehabPlan` pushes a single date to `missed`, so the calendar shows one missed day when several planned days have passed. It's cosmetic, because the plan itself re-anchors correctly.
2. **JSON import overwrites by id.** Importing an old export replaces a newer block with the same id and can roll back its log. Options: skip existing ids, keep the record with the later `updatedAt`, or ask.

## Open questions

- Should warm-up set pain count toward `maxPain`? At the moment it's only asked for when sharp pain was flagged during the warm-up.
- With very low targets (≈ 1 kg) the ± 10 % band is ± 0.1 kg, close to the scale's resolution and noise. Consider a minimum band width in kg.
- There is no DB schema version or migration path yet. Add one before the next change to record shapes.

## Verify on the real scale

From README → "First session with the real scale" and PROTOCOL.md:

- [ ] Advert rate (Ross reports about 6 Hz, dipping to 5.5), jitter, longest gap and repeat % (idle and pulling)
- [ ] Smoothing or lag inside the scale
- [ ] Peak accuracy against a known weight, and Reset behaviour
- [ ] Auto-sleep timeout, and whether adverts resume without reconnecting
- [ ] Stable flag and unit nibble behaviour (`st` code unverified)
- [ ] A full 24-rep CF test: data-quality rating and per-rep coverage
- [ ] ARC flight on Ross's phone: smoothness and battery over a full session, full-screen landscape, and sound levels on headphones (only checked in a desktop browser and by measuring levels)
- [ ] A full rehab session at a low target: band hit rate and overshoot tone behave sensibly
- [ ] A left rehab + right strength session on the real scale (1.26.0): swapping hands between sets, and whether 3 ladders in the rests feels right (only run with the simulator, shortened)

## Ideas

- Warm-up history: save warm-ups and use the last rough max to set targets from pull 1.
- Check the warm-up's rough max (last pull ÷ 0.9) against a real Pull max on the scale.

- Automated UI smoke test (e.g. Playwright with the simulator) for the rehab runner state machine, which currently has no tests.
