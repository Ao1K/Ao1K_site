# F2L pair choice

## Goal

Suggest the best F2L pair to solve next, along with a solution for it.

"Best" means best overall, not just the pair that is fastest to solve right now. We learn from what fast solvers choose, so nobody has to pick weights by hand. Copying solvers isn't the goal, because solvers make mistakes. But we also want to be realistic: no picking a unique first pair solution just because it makes the third pair easy.

## How it works now

The model takes the fastest known solution for each unsolved pair and scores it. The score combines the solution (estimated time, length, rotations) and the position (how visible the pair is, whether its pieces are stuck in slots, what the solution does to other pairs). It is a conditional logit: scores are compared only between pairs in the same position, and they turn into a probability for each pair.

- Model: `composables/recon/f2lPairChoice.ts`, with solve times from `F2LSpeedEstimator.ts`
- Data and training: `build-f2l-data`, `fit-f2l-speed`, and `fit-f2l-pair-choice` in `package-scripts.md`

Nothing in the app uses it yet.

## Measuring the model

We measure progress by how often the model picks the same pair as the solver, on solvers it wasn't trained on. Misses (where the solver chose a different pair) are split into two groups to investigate:

- **Likely solver mistakes.** The model was at least 80% sure of a different pair.
- **Other misses.** Every other miss, mostly where the model was unsure.

A confident miss where both pairs were free counts as an other miss, not a solver mistake.

Shrinking "other misses" isn't a goal. A model can shrink that group just by being more confident, without being more right.

## What we've tried

- **Other model types.** Random forest, boosted trees, and logistic regression came out about the same as conditional logit. Conditional logit stayed because its weights are easy to read.
- **Ranking every solution instead of every pair.** Slightly worse at predicting the pair.
- **More features.** Finer details about the position barely helped.
- **Looking ahead to the next pair.** No measurable gain, so it was left out. It could return as a toggle.
- **Generator count.** Counting the different layers a solution turns got a weight near zero. Counting only layers other than y, R, U, L and D got a clear penalty but didn't change agreement with solvers, so both were left out.
- **More data.** Going from about 800 solves to 9,200 made the weights much more certain but changed few picks.
- **Handedness.** All 12 solvers in the original data are righty, going by their R/U and L/U last layer algs. It hasn't been checked for the solvers added since.
- **Reviewing 12 disagreements by hand.** These were cases where the model was confident and the solver's choice had no clear reason. The model was right in 8, the solver in 2, and either was fine in 2. The cases weren't a random sample.

## What we've learned

- The model agrees with solvers about 70% of the time, against 62% for always picking the fastest pair. When it is at least 80% sure, it agrees 88% of the time.
- Other misses are about 27% of choices. Likely solver mistakes are about 4%.
- When the solver passes over a free pair for a pair that isn't free and loses it, the model was at least 80% sure of the free pair about half the time. In the rest, it usually still ranked the free pair first.
- Most disagreements are close calls, or the solver had a plausible reason.
- Solvers prefer visible pairs and short solutions. They avoid pairs with a piece stuck in another pair's slot.
- Solvers slightly avoid putting pieces into slots. Their choices don't show a preference for taking pieces out, even though that should be good.
- The next pair tends to be faster when front slots are still open. Solvers also prefer pairs that leave front slots open, though the preference is small.
- Faster solvers choose differently. They avoid stuck edges and slow solutions more than slower solvers do. Older solves are also slower, so some of this may be era.

## Not fully considered yet

- **How to judge the model.** Agreement with solvers is the measure for now, even though solvers make mistakes. The 80% cutoff for likely solver mistakes hasn't been checked beyond lost free pairs. Blind review by an expert could check it.
- **ZBLS.** Finishing with the front-right slot last is good for ZBLS, and a free pair matters less to people who use it. The model doesn't know whether the solver uses ZBLS, so it can't weigh the last slot or its angle properly.
- **Which slots stay open.** Solving both back slots first is usually better, and solving both front slots is often bad. The model sees which slots are open after each solution, but each slot counts on its own, so it can't tell that two open front slots are worth more together.
- **Solver speed.** Weights could vary with how fast the solver is, with suggestions based on the fastest ones.
- **Risk.** Some solutions are easier to perform without a mistake. Nothing measures this.
- **Solving several pairs at once.** Multislotting steps are left out of the training data.
- **Slower solutions for a better result.** Only the fastest known solution per pair is considered, so one that is slightly slower but leaves a better position is never suggested.
- **Planning.** Solvers may have planned early pairs during inspection, or simply seen one pair first.
- **Personal style.** Some solvers may prefer certain moves, such as RU over RUF.
- **Lefty solvers.** The speed estimate is fitted on righty solvers only.
