# Fingertrick Category Approximator

Takes an alg and guesses how a fast solver would turn it: which grip each move starts from, which
hand does it, and where the regrips go. It reports how many moves fall in each **fingertrick
category**. The F2L pair speed estimator (`f2l-pair-speed-estimator.md`) uses these counts as
features.

The real grips can't be known from an alg, so the approximator searches for the cheapest way to turn
it. Cost combines move discomfort with penalties for regrips, rolls, and overworking one hand.
Comfort alone is the wrong target: it gives paths with nearly one regrip per move.

All entry points are in `composables/recon/fingertrickApproximator.ts`. In each, `moves` is the alg
as a `Move3x3[]` parsed with `cube3x3`, and `framePolicy` is optional: `faithful` (default) or
`explore` (see Frames).

## `loadFingertrickTable(csvText, contactsJsonText)`

Input: the text of two owner-written files. Scripts read the files and pass the text in.

- `utils/fingertrickCategorical.csv`: which grips each move can start from, and the discomfort of
  each. Lists right-hand moves only; left-hand moves are made by mirroring.
- `utils/fingertrickContacts.json`: which thumb or finger contacts let a hand reach each move, extra
  discomfort for awkward contacts (pinch +1, push +2), and blocks for positions where a hand can't
  turn a layer. Pinch and push discomfort lives here, not in the CSV, because the same grip can
  allow a pinch by one hand and a plain pull by the other.

Output: the `table` the other entry points take. Throws on bad input.

## `approximateFingertricks(moves, table, framePolicy?, weights?)`

The main entry point. Finds the lowest-cost way to turn the alg and returns a path:

| Field | Meaning |
|-------|---------|
| `counts` | Category key → number of times used. The main output. |
| `steps` | The path in order, with the grip and span at the start of each step. For checking by hand. |
| `discomfort` | Sum of CSV and contact discomfort. |
| `penalties` | Count of each penalty feature (see Penalties). |
| `cost` | The value the search minimized. |

If no path can turn the alg, it returns `{ error, moveIndex, move }` naming the first unreachable
move. The search never invents a table entry. `weights` is optional and defaults to
`penaltyWeights`; the same is true for the functions below.

## `nearestDistinctRival(moves, owner, table, framePolicy?, weights?)`

Used by the scripts. Calls `cheapestOtherPath` repeatedly to find the cheapest path whose discomfort
and penalty counts differ from `owner`. Returns `{ rival, equivalents }`, where `equivalents` are the
paths passed over because they match `owner` on those counts, so no weights can separate them.

## `evaluatePath(moves, categories, table, framePolicy?, weights?)`

Scores a path the owner wrote. `categories` is the list of category keys in order. Returns the path
in the same shape as `approximateFingertricks`, or `{ error }` naming the first step that isn't
possible.

## Definitions

- **Grip:** a hand's thumb position, in signed quarter turns from home, clockwise as seen from that
  hand's side. Right thumb on top is `1`; left thumb on bottom is `1`. Home grip is `00`.
- **Span:** how far the fingers sit clockwise of the thumb. Home span is `2` (fingers opposite the
  thumb). Limits are in `handLimits`.
- **Category key:** `<move><leftGrip><rightGrip>[r1|r2]`, using the grips at the start of the move,
  such as `U01`, `U-10`, `R201r1`. The move is the one actually turned, which can differ from the
  written move (see Frames).
- **Regrip:** a hand changing thumb or span between moves. Key: `s-regripR01` or `h-regripL-10`,
  plus `s<span>` when it ends off home span. Soft (`s-`) when the hand is free; hard (`h-`) right
  after that hand moved, or after a wrist move or rotation.
- **Roll:** an `R`, `r`, `L` or `l` turn where the thumb stays 1 or 2 quarter turns behind the
  fingers, changing span. Lets a hand turn further than its thumb limit allows.
- **Grip shift:** the thumbs move slightly so a move on the same axis can turn a different, overlapping
  set of layers. `U` then `u`, or `R` then `r`, needs one. `R` then `l` does not, since the layers
  don't overlap. Each thumb remembers the face and wide layers turned since that hand's last regrip.
  A performed rotation clears both thumbs. Slices, rotations and the F/B axis are ignored. Counted as a
  `softRegrip`, with no step in the path.
- **Overwork:** two moves in a row by the same hand's fingers. Exempt when the two moves can be done
  at the same time. Only four pairs qualify, in either order: U' D, U D', F B', F' B.
- **Discomfort:** per-entry number from the CSV, `0` is fully comfortable.
- **Frame:** the rotation between the cube as written and the cube as held.

## Penalties

Cost is `discomfort + Σ weight · count` over these features. Weights are in `penaltyWeights` and
are set by `pnpm tune-penalty-weights`.

| Feature | Counts |
|---------|--------|
| `softRegrip` | Soft regrips. A regrip ending at thumb ±2 counts 2. Each grip shift counts 1. |
| `hardRegrip` | Hard regrips, counted the same way. |
| `overwork` | Overworked moves. |
| `roll` | Rolled quarter turns. |
| `rotation` | Performed rotations. |
| `endRegrip` | One per quarter turn of `h-reframe`, plus one if the thumbs are not at `00` at the end (see End of alg). |

## Key features

- **Contacts and holding:** each thumb and finger set rests on one of F, U, B, D. Every state must
  hold the cube (a thumb opposite another thumb or fingers), including during a move with the moving
  parts removed. A move is possible only when a listed contact can reach it.
- **Double turn direction:** an unprimed double turn can be done either way; the key names the way
  chosen.
- **Rotations:** a written rotation is either performed (costs one `rotation`, ends at a near-home
  grip) or absorbed (free, changes the frame).
- **Frames and layer swaps:** a move can be turned as its opposite wide or face partner (`R` as
  `l`), which changes the frame and relabels later moves. Under `faithful`, frames stay close to
  the alg as written: only a quarter `x` tilt can relabel moves freely. `explore` allows any swap
  or absorbed rotation.
- **End of alg (`faithful` only):** a path must end in the written frame with both thumbs at `00`.
  A path one quarter `x` off the written frame can tilt back for free, with no step in the path,
  by shifting the thumbs `(-1,+1)` for `x'` or `(+1,-1)` for `x`, if the thumbs stay within limits
  and the hands still hold the cube. Any other path off the written frame takes an `h-reframe` step.
  Then, if either thumb is not at `0`, the path pays one `endRegrip`, with no step in the path. So
  two paths that end with the hands in the same place pay the same, whatever frame they end in.
- **Precomputed matrix:** the loader builds every possible move, regrip and rotation for each of the
  225 hand states once, so the search only looks them up.
- **Search:** Dijkstra over (move index, hands, frame, last mover, layers each thumb holds), stored
  sparsely since most states are never reached. Ties break toward lower penalty cost, fewer swaps,
  home span, smaller grips, then CSV order, so output is deterministic. All three entry points run
  the same search with a tree of category paths: `approximateFingertricks` uses an empty tree,
  `cheapestOtherPath` must avoid ending on a path in the tree, and `evaluatePath` must follow its one
  path.

## Scripts

- `pnpm verify-fingertricks` checks fixtures and lists move tokens with no table entry. A fixture
  passes only if its expected path beats its nearest rival by more than 0.
  - Fixtures in `scripts/fingertrickFixtures.ts` are `{ alg, steps }`, optionally with `framePolicy`.
- `pnpm tune-penalty-weights` finds the `penaltyWeights` with the largest smallest margin across
  fixtures, using a linear program.

Details for both are in `package-scripts.md`.

## Files

| File | Contents |
|------|----------|
| `utils/fingertrickCategorical.csv` | Owner-written moves, start grips, discomfort. |
| `utils/fingertrickContacts.json` | Owner-written contacts and blocks. |
| `composables/recon/fingertrickApproximator.ts` | Loader, search, tuning helpers, constants. Pure, no I/O. |
| `scripts/fingertrickFixtures.ts` | Owner-written expected paths. |
| `scripts/verifyFingertricks.ts` | `pnpm verify-fingertricks`. |
| `scripts/tunePenaltyWeights.ts` | `pnpm tune-penalty-weights`. |
| `scripts/linearProgram.ts` | Simplex solver used by the tuner. |
