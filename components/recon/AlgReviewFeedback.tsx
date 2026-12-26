import type { ReactNode } from 'react';
import type { AlgReview, ReviewedAlg } from '../../composables/recon/algReview';
import { cube3x3 } from '../../utils/parser/cube3x3';
import DropdownIcon from '../icons/dropdown';
import FeedbackNotes from './FeedbackNotes';
import { CopyAlgButton, FavoriteAlgButton, PlayAlgButton, type PlaybackControls } from './ReviewAlgButtons';
import { cardGridClass, closedButSizedClass } from './CrossReviewFeedback';

const SHOWN_ALG_COUNT = 4;

interface AlgPanelProps extends PlaybackControls {
  reviewedAlg: ReviewedAlg;
  icon?: ReactNode;
  children?: ReactNode;
  dropdownContent?: ReactNode;
}

export function AlgPanel({ reviewedAlg: { moves, algset }, icon, children, dropdownContent, ...playback }: AlgPanelProps) {
  const alg = cube3x3.format(moves);
  const isShown = playback.playingAlg === alg;
  const panelClass = `rounded-sm border bg-primary-900 px-2 py-1 ${isShown ? 'border-primary-100' : 'border-neutral-600'}`;
  const algRow = (
    <div className="flex flex-row items-center gap-2">
      {icon}
      <span className="grow ff-space-adjust text-primary-100">{children ?? alg}</span>
      <FavoriteAlgButton moves={moves} algset={algset} />
      <CopyAlgButton moves={moves} noun="alg" />
      <PlayAlgButton moves={moves} noun="alg" {...playback} />
      {dropdownContent && <DropdownIcon className="shrink-0 text-lg transition-transform duration-300 rotate-180 group-open:rotate-0" />}
    </div>
  );

  return (
    <li>
      {dropdownContent ? (
        <details className={`group ${panelClass}`}>
          <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden text-neutral-500 group-hover:text-neutral-200 group-has-[button:hover]:text-neutral-500 transition-colors">
            {algRow}
          </summary>
          <div className="mt-1 w-0 min-w-full text-xs">{dropdownContent}</div>
        </details>
      ) : (
        <div className={panelClass}>{algRow}</div>
      )}
    </li>
  );
}

export default function AlgReviewFeedback({ review, ...playback }: { review: AlgReview } & PlaybackControls) {
  const shownAlgs = review.suggestions.slice(0, SHOWN_ALG_COUNT);
  const otherAlgs = review.suggestions.slice(SHOWN_ALG_COUNT);

  return (
    <div className="@container flex flex-col gap-2">
      <FeedbackNotes notes={review.notes} moveCount={review.redundancy.moves.length} />
      {shownAlgs.length > 0 && (
        <div className="inline-grid w-fit gap-2">
          <ul className={`${cardGridClass} overflow-y-hidden`}>
            {shownAlgs.map(reviewedAlg => <AlgPanel key={cube3x3.format(reviewedAlg.moves)} reviewedAlg={reviewedAlg} {...playback} />)}
          </ul>
          {otherAlgs.length > 0 && (
            <details className={closedButSizedClass}>
              <summary className="cursor-pointer text-neutral-400">+{otherAlgs.length} alternative{otherAlgs.length === 1 ? '' : 's'}</summary>
              <ul className={`mt-2 ${cardGridClass} overflow-y-auto max-h-100`}>
                {otherAlgs.map(reviewedAlg => <AlgPanel key={cube3x3.format(reviewedAlg.moves)} reviewedAlg={reviewedAlg} {...playback} />)}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
