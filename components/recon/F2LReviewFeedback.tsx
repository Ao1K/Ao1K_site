import { useState } from 'react';
import type { F2LReview, F2LRevision } from '../../composables/recon/f2lReview';
import type { PairChoiceReview, PairComparison } from '../../composables/recon/f2lPairChoiceReview';
import { simplePairIcon } from '../../composables/recon/stepIconDescriptors';
import { useSyncedSettings, type CubeColors } from '../../composables/useSettings';
import { cube3x3 } from '../../utils/parser/cube3x3';
import { redToGreenColor } from '../../utils/redToGreenColor';
import DropdownIcon from '../icons/dropdown';
import { AlgPanel } from './AlgReviewFeedback';
import { cardGridClass } from './CrossReviewFeedback';
import FeedbackNotes, { NoteText, plainText } from './FeedbackNotes';
import { StepIconSvg } from './IconStack';
import type { PlaybackControls } from './ReviewAlgButtons';

const FACE_OF_COLOR: Record<string, keyof CubeColors> = {
  white: 'up',
  yellow: 'down',
  green: 'front',
  blue: 'back',
  red: 'right',
  orange: 'left',
};

const REASON_VIEWS = ['Simple', 'Detailed'] as const;
const FULL_COLOR_VALUE = 1;
const signedValueFormat = new Intl.NumberFormat('en-US', { signDisplay: 'always', minimumFractionDigits: 2, maximumFractionDigits: 2 });

function RevisedAlg({ revision: { moves, changedStart, changedEnd } }: { revision: F2LRevision }) {
  const keptStart = cube3x3.format(moves.slice(0, changedStart));
  const changed = cube3x3.format(moves.slice(changedStart, changedEnd));
  const keptEnd = cube3x3.format(moves.slice(changedEnd));

  return (
    <>
      {keptStart}{' '}
      <span className="text-cube-green">{changed}</span>{' '}
      {keptEnd}
    </>
  );
}

function DetailedReasons({ allReasons, total }: PairComparison) {
  const rowClass = 'col-span-2 grid grid-cols-subgrid';
  const valueClass = 'text-right font-medium tabular-nums';

  return (
    <ul className="grid grid-cols-[auto_1fr] gap-x-2">
      {allReasons.map(({ value, text }) => (
        <li key={plainText(text)} className={rowClass}>
          <span className={valueClass} style={{ color: redToGreenColor((value / FULL_COLOR_VALUE + 1) / 2) }}>{signedValueFormat.format(value)}</span>
          <span><NoteText text={text} /></span>
        </li>
      ))}
      <li className={`${rowClass} mt-1 border-t border-neutral-600 pt-1 text-primary-100`}>
        <span className={valueClass}>{signedValueFormat.format(total)}</span>
        <span>Total</span>
      </li>
    </ul>
  );
}

function PairChoiceReasons({ comparison }: { comparison: PairComparison }) {
  const [view, setView] = useState<(typeof REASON_VIEWS)[number]>('Simple');
  const { mainReasons } = comparison;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-row items-center gap-1">
        <span className="pl-1 font-semibold text-primary-100">Reasoning</span>
        <div className="flex gap-0.5 rounded-sm bg-primary-700 p-0.5">
          {REASON_VIEWS.map(option => (
            <button
              key={option}
              type="button"
              onClick={() => setView(option)}
              aria-pressed={view === option}
              className={`px-3 py-1 rounded-xs text-xs font-semibold ${view === option ? 'bg-primary-300 text-dark shadow-sm' : 'text-primary-300 hover:text-primary-100'}`}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
      {view === 'Detailed' && <DetailedReasons {...comparison} />}
      {view === 'Simple' && mainReasons.length > 0 && (
        <ul className="list-disc pl-4">
          {mainReasons.map(reason => <li key={plainText(reason)}><NoteText text={reason} /></li>)}
        </ul>
      )}
      {view === 'Simple' && mainReasons.length === 0 && <p>No single reason stands out</p>}
    </div>
  );
}

function PairChoiceFeedback({ pairChoice, ...playback }: { pairChoice: PairChoiceReview } & PlaybackControls) {
  const { settings: { cubeColors } } = useSyncedSettings();
  const { category, headline, suggestedPairs, comparisonWithRunnerUp } = pairChoice;
  const headlineNote = <FeedbackNotes notes={[{ category, text: headline }]} />;

  return (
    <section className="flex flex-col gap-1 pt-2">
      <h4 className="font-medium text-primary-100">Pair choice</h4>
      {comparisonWithRunnerUp === null ? headlineNote : (
        <details className="group w-fit">
          <summary className="flex cursor-pointer list-none flex-row items-center gap-2 [&::-webkit-details-marker]:hidden">
            {headlineNote}
            <DropdownIcon className="shrink-0 text-lg text-neutral-500 transition-[rotate,color] duration-300 rotate-180 group-open:rotate-0 group-hover:text-neutral-200" />
          </summary>
          <div className="mt-1 pl-6 text-xs"><PairChoiceReasons comparison={comparisonWithRunnerUp} /></div>
        </details>
      )}
      {suggestedPairs.length > 0 && (
        <ul className="mt-1 flex w-fit min-w-[min(21.75rem,100%)] flex-col gap-2 pl-7">
          {suggestedPairs.map(({ pairColors, moves, comparisonWithUser }) => (
            <AlgPanel
              key={pairColors.join('-')}
              dropdownContent={<PairChoiceReasons comparison={comparisonWithUser} />}
              reviewedAlg={{ moves, algset: 'f2l' }}
              icon={(
                <div className="w-6 h-6 shrink-0">
                  <StepIconSvg descriptor={simplePairIcon(
                    cubeColors[FACE_OF_COLOR[pairColors[0]]],
                    cubeColors[FACE_OF_COLOR[pairColors[1]]],
                  )} />
                </div>
              )}
              {...playback}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export default function F2LReviewFeedback({ review, ...playback }: { review: F2LReview } & PlaybackControls) {
  const { notes, redundancy, revision, solutions, pairChoice } = review;

  return (
    <div className="@container flex flex-col gap-2">
      {notes.length > 0 && <h4 className="-mb-1 font-medium text-primary-100">Your solution</h4>}
      <FeedbackNotes notes={notes} moveCount={redundancy.moves.length} />
      {revision && (
        <ul className="w-fit">
          <AlgPanel reviewedAlg={{ moves: revision.moves, algset: 'f2l' }} {...playback}>
            <RevisedAlg revision={revision} />
          </AlgPanel>
        </ul>
      )}
      {solutions.length > 0 && (
        <ul className={`w-fit ${cardGridClass}`}>
          {solutions.map(moves => <AlgPanel key={cube3x3.format(moves)} reviewedAlg={{ moves, algset: 'f2l' }} {...playback} />)}
        </ul>
      )}
      {pairChoice && <PairChoiceFeedback pairChoice={pairChoice} {...playback} />}
    </div>
  );
}
