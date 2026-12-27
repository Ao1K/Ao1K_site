# F2L solution ranking spec

Status: not started.

## Goal

Rank the editor's F2L suggestions in two separate steps:

1. **Solution ranking** orders the solutions for one pair. It needs a new trained model, described here.
2. **Pair choice** orders the pairs. It uses the existing model in `f2lPairChoice.ts`.

The list keeps its current layout: saved algs, then every solution for the top pair, then every solution for the second pair, and so on. `rankSuggestions` already groups by pair this way.

Today `getF2LSuggestions` (`composables/recon/SimpleCubeInterpreter.tsx`) does both steps with `AlgSpeedEstimator`, whose numbers were tuned by hand.

## Test results

Measured on 2,512 recorded steps from 184 solvers, using one in six of the available solves. Each score is how often the top solution is the one the solver used, among all known solutions for that pair (about 30). Trained versions were tested on solvers left out of the fit.

| Ranking | Match |
| --- | --- |
| `F2LSpeedEstimator` seconds alone, M/E/S/B last | 61.6% |
| `AlgSpeedEstimator`, hand tuned | 66.9% |
| Same parameters, added together, trained | 70.7% |
| Same formula, trained | 71.7% |
| Added parameters + seconds | 72.8% |
| Added parameters + bad edges and open slots | 73.2% |
| Added parameters + seconds, bad edges, and open slots | 75.6% |

- Gains over the hand tuned version have a margin of about ±0.8 points (one standard error).
- Seconds alone rotates too little: it picks `F U F'` where most solvers use `y' R U R'` or `y L U L'`. Don't order solutions by seconds alone.
- Pair choice weights don't order solutions within a pair well either (60.9%).
- About half of the recorded steps were left out, because the solver's exact solution isn't in our compiled algs.

## Where the preferences come from

Train on the solutions solvers used, then check the result with A/B answers from the user.

Solver data is large and already recorded. The user's answers are the better judge of a good suggestion, since solvers make mistakes, but there will be far fewer of them. In a simulation that used solver picks as the answers, a model trained only on A/B answers needed about 200 to equal the hand tuned version and 400 or more to beat it. Real answers may be more or less consistent than that.

## Solution model

A conditional logit, like pair choice. A choice is one recorded step: the solution used, against the other known solutions for the same pair.

Features:

- **Moves:** the number of turns of each layer, the number of half turns, the number of different layers, and whether any layer is in the old estimator's `eoLayers`. Merge or drop layers that are too rare to fit (`u`, `b`, `x`, `z`).
- **Seconds:** the stored time described below.
- **Position afterwards:** the number of bad edges, and which slots are still open (front right, front left, back right), as seen after any rotation in the solution.

Counting visible stickers added nothing measurable. Drop any other feature that doesn't help held-out solvers.

Build the choices by reusing the replay code in `scripts/buildF2LData.ts`:

- Take candidates from `findPairAlgs`, without duplicates.
- Before matching, combine the solver's moves and drop the final AUF.
- Record every candidate, not only the fastest.

Files, following the pair choice ones:

- `composables/recon/f2lSolutionRanking.ts`: features and score, shared by the app and the scripts.
- `scripts/fitF2LSolutionRanking.ts`: fits, tests on held-out solvers against `AlgSpeedEstimator`, prints the weights with margins of error, and writes the weights.
- `utils/f2lSolutionWeights.json`

**Handedness:** describe `R`/`L`, `r`/`l`, and the right and left slots as the dominant and nondominant side, and swap them for left-handed users. The data has no handedness column. Until left-handed solvers are identified, assume everyone is right-handed.

## ZBLS

Keep a system like the current one: when ZBLS is on in the settings, solutions that also solve EO get a bonus, and the bonus is larger with fewer pairs left. When it's off, there is no bonus.

- Add the bonus to the solution score when `hasEOsolved` is true. Fit one value each for the last pair, one pair left afterwards, and two or more left. They come from the A/B answers and replace `eoBonusByPairsLeft` (100, 1, 0.5, 0.25), which is in `AlgSpeedEstimator` units.
- The committed code gives the bonus whenever `hasEOsolved` is true, without checking the setting. `hasEOsolved` can be true for plain F2L algs with ZBLS off.
- Don't train the bonus on solver data. Solvers' ZBLS steps are in there but aren't labeled as ZBLS, and nothing says whether a solver uses it.
- The bonus only orders solutions within a pair. Leave it out of the score that goes to pair choice, which knows nothing about ZBLS.

## A/B questions

200 questions to start. Each shows one position and two solutions for the same pair.

| Questions | Purpose | How to pick them |
| --- | --- | --- |
| 80 | Measure how good each ranking is | Random positions, and two solutions near the top |
| 50 | Show which ranking is right when they disagree | The trained model's best solution against `AlgSpeedEstimator`'s best |
| 60 | Fit the ZBLS bonus | A solution that also solves EO against the best one that doesn't: 20 on the last pair, 20 with one pair left afterwards, 20 with two or more left |
| 10 | Measure how consistent the answers are | Repeats, spread through the first two groups, with the sides swapped |

- Take positions from recorded solves, and randomize the sides.
- Mix the first two groups and the repeats, and ask them first with ZBLS off. Skip positions where either solution solves EO.
- Ask the ZBLS questions last, as one block, so the user only changes their thinking once.
- In the ZBLS block, choose each question using the answers so far. Pick a score gap close to where the user currently seems to switch between the two solutions, because those answers narrow down the bonus fastest.

Ship the model if it agrees with the user more often than `AlgSpeedEstimator` on the 80 random questions. "Same" answers count for neither.

If the misses show a pattern, first look for a missing feature. Otherwise refit with the solver weights as the starting point, penalize moving away from them, and add the A/B answers. Hold out part of the answers to check that refit.

### Page

A page that only works in development. Put UX and answering speed above everything else: the user should be able to look, decide, and press one key.

```
 12 / 200                                    ZBLS on

                   [ cube before ]

       y' R U R'             |          F U F'
     [ cube after ]          |       [ cube after ]

          ←                 ↓ same                →
```

- **One screen.** Nothing scrolls, and nothing moves between questions. The solutions and cubes keep their exact places, whatever the length of the text.
- **One key per answer:** left arrow for the left solution, right arrow for the right one, down arrow for "same", and Backspace to go back one question. Clicking a solution's half also picks it. The keys work as soon as the page loads, with no focus needed.
- **No confirmation.** An answer saves and shows the next question immediately. Prepare the next question ahead of time, so there is no loading. Ignore held-down keys, so one press can't answer two questions.
- **Cube before:** large, at the angle the solver has at that moment. Keep the pair's two pieces at full color and dim the rest slightly. Use hint stickers for the hidden faces, so a pair in the back is visible without turning the cube.
- **Cubes after:** smaller, one under each solution, at the angle that solution leaves. Show the unsolved pairs and open slots at full color. Without these the user would have to work out rotations, open slots, and EO in their head.
- **Solutions:** the largest text on the page, including the AUF and rotations, aligned to the center line so the two are easy to compare.
- **ZBLS label:** only in the ZBLS block. In that block, also mark bad edges on the cubes after.
- **Leave out:** scores, times, move counts, which solution the solver used, solver names, the scramble, and instructions beyond the key hints.
- **Resume:** reloading continues at the first unanswered question.

Reuse `buildCubeSvgBody` (`utils/cubeSvgRender.ts`) for the cubes, which already supports highlighting, dimming, and hint stickers. Save answers with a server action. Check `process.env.NODE_ENV` in both the page and the action, so neither works in production.

Save each answer to a tracked file with the position, both solutions, the previous step, which group the question is from, and whether ZBLS was on. The answers can then be reused after a refit.

## Stored seconds

Estimating seconds takes several ms per solution. Estimating every solution live took a median of 63 ms and up to 457 ms per call. Reading stored times took about 1 ms, including scoring every solution with the pair choice model.

- In `utils/algCompilerCore.ts`, store `secondsWithoutAuf` with each f2l and zbls alg: `estimateF2LSeconds(splitLeadingAuf(moves).core)`, rounded to 3 decimals. Return it from `searchByPosition` in `ExactAlgSuggester.tsx`.
- Store one time per alg, not one per AUF. When building a suggestion, add the AUF time from the speed weights at a neutral grip:
  - `U`: `startAuf + categoryWeights["U00"]`
  - `U2`: `startAuf + halfTurns + categoryWeights["U200"]`
  - `U'`: `startAuf + categoryWeights["U'00"]`
- This is within 0.005 s of the full estimate on average. `reconstructF2LAlg` has to return the AUF it used.
- The core keeps a leading `y`, so its time is included. `findPairAlgs` puts its own `y` in front of compiled algs, which can add or cancel a rotation. Adjust stored times there by the `rotations` weight for each rotation added or removed.

## Editor ranking

In `getF2LSuggestions`:

1. Score each solution with the solution model, plus the ZBLS bonus when ZBLS is on.
2. Remove solutions that score far below the best one for their pair. This replaces the 1.5× time cutoff. Choose the limit so that lists stay about as long as now and keep the solver's solution at least as often. Solutions that also solve EO stay in the list when ZBLS is on, as now.
3. Score each pair with the pair choice model, using its top solution. A solution that solves two pairs counts for both.
4. Order by pair, then by solution score.

Pair choice needs the position and the previous step's moves. Pass both to `getAlgSuggestions` from `handleAlgSuggestions` in `components/recon/_PageContent.tsx`, and from `tests/autocompleteSolve.ts`. The previous step is the last line that has moves. If it is the first step, leave out its inspection rotations.

`/algs` shows one pair without a real position, so use only the move and seconds features there.

## Review

After the editor works, use the solution model in `findPairAlgs` too, so the review and the editor pick the same solution for each pair. This changes the pair choice training data, so run `build-f2l-data` and `fit-f2l-pair-choice` again. Compare held-out agreement (73.0% now) before keeping it.

This isn't circular as long as solutions are never picked with pair choice weights. The order is: speed weights, `compile-algs f2l zbls`, solution weights, `build-f2l-data`, pair choice weights.

## Order of work

Do these as separate commits, and check each before starting the next:

1. Stored seconds. Suggestions shouldn't change.
2. The solution model and its fit script. The app shouldn't change.
3. The A/B page, the answers, the ZBLS bonus, and the decision to ship or not.
4. Solution ranking in the editor.
5. Pair choice in the editor.
6. The review, and the pair choice refit.

Run `autocomplete-solve` and `f2l-label-snapshot` at each step. The snapshot's alg lists will change in step 4 and its labels shouldn't. Re-record it only after the user approves the new order.

`AlgSpeedEstimator` stays for last layer suggestions, alg review, and cross scoring. Cross scoring adds its numbers together, so don't mix the new scores into it.
