# The Solve Review System

The solve breakdown grades a reconstruction line by line and summarizes the whole solve in a
Key Takeaways section. The entry point is `reviewSolve` in `composables/recon/solveReview.ts`, and
`SolveBreakdown.tsx` displays the result. Each kind of line (cross, F2L, alg, AUF) has its own review
module in `composables/recon` and its own feedback component, `components/recon/*ReviewFeedback.tsx`.

## Two passes

The **line pass** gives each line at most one review. The **solve pass** (`reviewTakeaways`) reads the
finished line reviews to produce the takeaways, and never changes them. Anything shown on a line is
decided in the line pass, even if it needs context from the rest of the solve. Keeping that direction
one-way means the passes can't depend on each other's ordering.

## Shared shape

Every review extends `ReviewFeedback` (`FeedbackNotes.tsx`), so code that only needs the grade or the
notes works on any kind of review. A `null` category means no grade can be given.

Add a structured field to `ReviewFeedback` only when the solve pass needs to count or filter something
across lines. Otherwise it belongs on that kind's own type.

A note's `moveIndexes` count from the start of the reviewed moves. For F2L, those can include moves from
earlier lines.

## Cross review

Redundant moves already raise the move count, so in the cross they get a note but no separate penalty.
Rotations at the start of the line are treated as inspection and never count as redundant.

## F2L review

`f2lReview.ts` reviews an **attempt**: the line that solved the pair, plus any lines right before it
that didn't finish a step. The solution is graded by estimated time lost against the known solutions for
the same pair. These choices are easy to misread:

- **Rare layers.** Known solutions with M, E, S, or B moves are skipped unless the solver used
  that layer, because the speed estimator had very few of those moves to learn from.
- **Redundant moves.** The time is estimated after removing them, so the mistake count is the only
  penalty for them. Removal repeats, because removing some moves can put others next to each other:
  `U L U' U L' U` has three mistakes. If more than 4 moves in the attempt are redundant, the grade is
  always `bad`, even when there's nothing to compare against.
- **EO feedback comes first.** Not using a good edge is reported before suggesting a new insert or
  pairing, because fixing it changes the whole approach.
- **Extra rotations** are only mentioned when the edge was good, because a bad edge is a normal reason
  to rotate.
- **Inserts of `great` solutions.** A better insert is suggested with no minimum time difference. Both
  versions start the same way, so most of the estimation error cancels out.
- **Solving EO with the pair** raises the solution grade, since a slower solution may have been chosen
  for that. Penalties for redundant moves and pair choice apply afterward.

Lines that solve more than one pair are not compared yet.

## Pair choice

`f2lPairChoiceReview.ts` compares the solver's pair with the pairs the model prefers. It only affects the
line's grade when the choice is graded `bad`. See `f2l-pair-choice.md` for the model.

Simple reasoning groups related model features, and only gives reasons in favor of the pair. Detailed
reasoning lists each feature's weight times the difference between the two pairs, including reasons
against it.

## Lesson links

Links in `lessonLinks.ts` follow the `lesson-dev` branch, so some don't work until it is merged.
