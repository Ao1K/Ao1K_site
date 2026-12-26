# ZBLL ranking spec

Status: not started. The user plans more changes before the weights are fitted. Confirm the penalty list and the open questions with them first.

## Goal

Order ZBLL suggestions within a case the way solvers would choose them. Each alg gets a score made of its `LLEstimator` seconds plus penalties for things solvers avoid. The penalty weights are fitted on the ZBLL algs solvers used in `utils/reconz_data/raw_reconz_data.csv`.

ZBLL suggestions are currently ordered by `estimatedSeconds` alone, in the `rankSuggestions` comparator in `getLLSuggestions` (`composables/recon/SimpleCubeInterpreter.tsx`).

## Score

`score = secondsWeight * estimatedSeconds + sum(penaltyWeight * count)`. Lower is better.

| Penalty | Count |
| --- | --- |
| `nondominantTurns` | `L` turns for a right-handed user, `R` turns for a left-handed user |
| `fTurns` | `F` turns |
| `bTurns` | `B` turns |
| `dTurns` | `D` turns |
| `slices` | `M`, `E`, and `S` turns |
| `rotations` | `x`, `y`, and `z` |
| `distinctMoveTypes` | different layers used, from `cube3x3.layer` |

- Wide moves have no penalty. They still affect `estimatedSeconds` and `distinctMoveTypes`.
- Leave `AlgSpeedEstimator` out of the score. Its layer costs include wide moves.
- A half turn counts once. `LLEstimator` already charges for half turns.
- Count over the alg without its pre-AUF, post-AUF, or trailing rotations. After a rotation or slice, `addPostAuf` can write the post-AUF as a layer other than `U`, which would add a false penalty. `LLsuggester` already adds AUF time to `estimatedSeconds`.

The weights are preferences, not turning times. Don't show the score to users as seconds, and keep `estimatedSeconds` unchanged.

## Handedness

One set of weights serves both hands. It is fitted in terms of the dominant and nondominant hand, and the user's handedness decides which layer is nondominant.

- Compute penalties when suggestions are built, from the alg's moves and `this.handedness`. The compiled ZBLL files then don't need a new field.
- Off-hand algs, which appear only when saved, use the same rule. A right-handed user's saved lefty alg is charged for its `L` turns.
- An alg and its M mirror must get the same penalties when handedness is also swapped.

## Implementation

1. **`composables/recon/zbllRanking.ts`**: the feature list, a function that counts features from moves and handedness, and the score. The app and the fit script both use it, as `f2lPairChoice.ts` does for F2L.
2. **`utils/zbllRankingWeights.json`**: fitted weights, written by the script.
3. **`scripts/fitZBLLRanking.ts`** and a `fit-zbll-ranking` entry in `package.json`: builds the choices, fits, and prints the measurements below. See `scripts/fitF2LPairChoice.ts` for a conditional logit fit using `choleskySolve`.
4. **`LLsuggester.tsx`**: `getValidPrePostAufAlgs` returns `moves` with AUF included. Also return what the penalties need, such as the alg's moves before AUF is added.
5. **`SimpleCubeInterpreter.tsx`**: use the score in the comparator for ZBLL. OLL and PLL keep their current order: frequency, then `time`.
6. **`docs/package-scripts.md`**: document `fit-zbll-ranking`. It must be rerun after `fit-ll-speed` followed by `compile-algs zbll`, because both change `estimatedSeconds`.

## Training data

A choice is one ZBLL solve: the alg used, against every other alg compiled for that case.

- The moves are in the `stage1` to `stage8` columns, as a JSON list of lines. Use 3x3 solves and lines whose comment says `ZBLL`. The `stageN_alg` columns hold case names.
- Keep one reconstruction per solver and scramble.
- Match a used alg to the compiled list by its body: merge repeated turns of the same layer, strip AUF with `splitAuf`, then normalize and unprime half turns. Print how many steps have no match.
- For a left-handed solver, mirror the used alg with `cube3x3.mirror(moves, 'M')`, then match it against the righty list. All training rows are then in right-handed form, where `L` is nondominant.
- Leave out a right-handed solver's algs that only turn the left side. Mirroring them would record nondominant turns as dominant ones.
- Count each solver's use of an alg once, so frequent solvers don't dominate.
- Skip cases with only one compiled alg.

## Keeping the test fair

OLL and PLL frequencies (`utils/algFrequencies.tsx`) are the test set. Never fit on them or on OLL and PLL choices, and never use them to pick features or shrinkage.

- Drop every ZBLL case that contains an alg also found in the compiled OLL or PLL lists. Check mirrors too.
- Choose between versions on held-out ZBLL choices only. Hold out solvers and cases together: predict each choice with weights fitted on neither its solver nor its case.
- Run the OLL and PLL test once, after the version is chosen.

## Measuring

Compare three rankings: the new score, `estimatedSeconds` alone, and `AlgSpeedEstimator`. On both the held-out ZBLL choices and the OLL and PLL test, report:

- how often the first pick is the alg used (for OLL and PLL, the most used alg)
- how often that alg is in the top 3
- how often a more used alg is ranked above a less used one
- 95% ranges for the differences between rankings, resampling whole cases

Also print each weight with its margin of error, resampling solvers.

For the OLL and PLL test:

- Use the righty compiled lists with right-handed penalties, and cases with at least 10 uses and 2 algs.
- Leave out algs that only turn the left side. Their stored `frequency` is copied from their mirrors.
- `LLEstimator` was fitted on times for many of these algs. For each case, refit it without that case's algs before scoring.

Ship the new score if it beats `estimatedSeconds` alone and is no worse than `AlgSpeedEstimator` on the held-out ZBLL choices and the OLL and PLL test.

## Open questions for the user

- Does a nondominant wide turn (`l` for a right-handed user) count toward `nondominantTurns`? The table above counts only `L`.
- How should left-handed solvers be identified in the data? It has no handedness column. One option is to compare how often each solver uses R/U and L/U algs.
- What other changes are planned for the penalties?
