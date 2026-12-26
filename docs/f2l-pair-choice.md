# F2L pair choice

## Goal

Suggest the best F2L pair to solve next, along with a solution for it.

"Best" means best overall, not just the pair that is fastest to solve right now. We learn from what fast solvers choose, so nobody has to pick weights by hand. Copying solvers isn't the goal, because solvers make mistakes. But we also want to be realistic: no picking a unique first pair solution just because it makes the third pair easy.

A feature that improves agreement with solvers still gets left out if its weight is unrealistic or would lead to bad suggestions.

## How it works

`composables/recon/f2lPairChoice.ts` scores the fastest known solution for each unsolved pair, using the solution, the position, and the step the solver just did. It is a conditional logit: scores only mean something relative to the other pairs in the same position.

The F2L review turns the scores into feedback. See "Pair choice" in `solve-review.md`. For data and training, see `package-scripts.md`.

## Measuring the model

We measure how often the model picks the same pair as the solver, on solvers it wasn't trained on. It agrees about 73% of the time, against 62% for always picking the fastest pair.

Misses are split into likely solver mistakes, where the model was very sure of a different pair, and other misses. Shrinking "other misses" isn't a goal. A model can do that just by being more confident, without being more right.

Agreement is a weak measure, since solvers make mistakes. Most disagreements are close calls, or the solver had a plausible reason. In 12 confident disagreements reviewed by hand, the model was right in 8, the solver in 2, and either was fine in 2, but they weren't a random sample. Blind review by an expert would be a better check.

## Tried and left out

- **Other model types.** Random forest, boosted trees, and logistic regression did about the same. Conditional logit stayed because its weights are easy to read. Boosted trees were tried again with the current features and gained under 1 point.
- **Ranking every solution instead of every pair.** Slightly worse.
- **Separate weights after the cross.** Rejected as unrealistic, despite a gain of under 1 point.
- **Many small features.** About 50 more weights added about 2 points together, but most did little on their own.
- **Cancelling into the solution.** Raised agreement, but the weight was negative, so it would have penalized efficient solutions.
- **Looking ahead to the next pair.** No measurable gain. It could return as a toggle.
- **Generator count.** No gain, even when counting only layers other than y, R, U, L and D.
- **Corner and edge touching in the top layer.** Meant to penalize awkward cases, but the weight was positive in every version tried. `seconds` already covers the slow cases.
- **More data.** Going from about 800 solves to 9,200 made the weights more certain but changed few picks.

## What we've learned

- How visible a pair was during the previous step helped more than any other feature we added.
- Solvers don't show a preference for taking pieces out of slots, even though that should be good.
- The next pair tends to be faster when front slots are still open.
- Faster solvers avoid stuck edges and slow solutions more than slower solvers do. Older solves are also slower, so some of this may be era.

## Known gaps

- **ZBLS.** Finishing with the front-right slot last is good for ZBLS, and a free pair matters less to people who use it. The model doesn't know whether the solver uses it.
- **Which slots stay open.** Solving both back slots first is usually better, and solving both front slots is often bad. Apart from diagonals, each slot counts on its own, so the model can't tell that two open front slots are worth more together.
- **Solver speed.** Weights could vary with how fast the solver is.
- **Risk.** Some solutions are easier to perform without a mistake. Nothing measures this.
- **Solving several pairs at once.** Multislotting steps are left out of the training data.
- **Slower solutions for a better result.** A solution that is slightly slower but leaves a better position is never suggested.
- **Planning.** Solvers may have planned early pairs during inspection, or simply seen one pair first.
- **Personal style.** Some solvers may prefer certain moves, such as RU over RUF.
- **Lefty solvers.** The speed estimate is fitted on righty solvers only. The 12 original solvers are righty, and the ones added since haven't been checked.
