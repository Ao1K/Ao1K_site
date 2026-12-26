'use client';
import { Fragment, useCallback, useState } from 'react';
import { ICON_SIZE_CONFIG } from '../../composables/useSettings';
import { StepIconSvg } from './IconStack';
import DropdownIcon from '../icons/dropdown';
import CrossReviewFeedback from './CrossReviewFeedback';
import FeedbackNotes, { FeedbackLabel, isMarkedNote, MarkedMoves, type ShownMove } from './FeedbackNotes';
import F2LReviewFeedback from './F2LReviewFeedback';
import AlgReviewFeedback from './AlgReviewFeedback';
import AUFReviewFeedback from './AUFReviewFeedback';
import type { LineReview } from '../../composables/recon/solveReview';
import { colorDict } from '../../utils/sharedConstants';
import { cube3x3, type Move3x3 } from '../../utils/parser/cube3x3';
import {
  FLIGHT_BOX_CLASS,
  PAGE_TRANSITION_NAMES,
  flightStyle,
  iconTransitionName,
  lineTransitionName,
  type BreakdownLine,
  type BreakdownSession,
  type BreakdownWord,
} from '../../composables/recon/breakdownTransition';

const { lineHeight, iconWidth } = ICON_SIZE_CONFIG.medium;

const stepLabel = (line: BreakdownLine) => {
  if (line.review?.kind === 'auf') return 'AUF';
  const info = line.iconDatum?.compiledStepInfo;
  if (!info || info.type === 'cross' || info.type === 'f2l') return null;
  if (info.name) return info.nameType ? `${info.nameType.toUpperCase()} ${info.name}` : info.name;
  return info.step;
};

function readWrittenMoves(words: readonly BreakdownWord[]): ShownMove[] {
  const writtenMoves: ShownMove[] = [];
  let openParens = '';
  for (const { text, className } of words) {
    if (className === colorDict.move) {
      writtenMoves.push({ before: openParens, text, after: '', isFromEarlierLine: false });
      openParens = '';
    } else if (className === colorDict.paren) {
      const lastMove = writtenMoves.at(-1);
      for (const character of text) {
        if (character === '(') openParens += character;
        else if (lastMove) lastMove.after += character;
      }
    }
  }
  return writtenMoves;
}

function listShownMoves({ words, review }: BreakdownLine): ShownMove[] {
  const moves = review?.value.redundancy?.moves ?? [];
  const earlierMoveCount = review?.kind === 'f2l' ? review.value.earlierMoveCount : 0;
  const plainMoves = moves.map((move, index) => ({
    before: '',
    text: cube3x3.format([move]),
    after: '',
    isFromEarlierLine: index < earlierMoveCount,
  }));
  const writtenMoves = readWrittenMoves(words);
  const hasRepeatedGroup = writtenMoves.length !== moves.length - earlierMoveCount;
  return hasRepeatedGroup ? plainMoves : [...plainMoves.slice(0, earlierMoveCount), ...writtenMoves];
}

export interface BreakdownPlayRequest {
  lineIndex: number;
  startLineIndex: number;
  moves: Move3x3[];
  isFinished?: boolean;
}

interface SolveBreakdownProps {
  session: BreakdownSession;
  playingRequest: BreakdownPlayRequest | null;
  onPlay: (request: BreakdownPlayRequest) => void;
  onStop: () => void;
}

interface LineReviewFeedbackProps {
  review: LineReview | undefined;
  playingAlg: string | null;
  isPlaybackFinished: boolean;
  onPlay: (moves: Move3x3[]) => void;
  onStop: () => void;
}

function LineReviewFeedback({ review, ...playback }: LineReviewFeedbackProps) {
  switch (review?.kind) {
    case 'cross':
      return <CrossReviewFeedback review={review.value} {...playback} />;
    case 'f2l':
      return <F2LReviewFeedback review={review.value} {...playback} />;
    case 'alg':
      return <AlgReviewFeedback review={review.value} {...playback} />;
    case 'auf':
      return <AUFReviewFeedback review={review.value} />;
    default:
      return <p></p>;
  }
}

export default function SolveBreakdown({ session, playingRequest, onPlay, onStop }: SolveBreakdownProps) {
  const { lines, takeaways, viewTransition } = session;
  const [isFlightDone, setIsFlightDone] = useState(viewTransition === null);
  const waitForFlight = useCallback((root: HTMLOListElement | null) => {
    if (root) viewTransition?.finished.then(() => setIsFlightDone(true));
  }, [viewTransition]);

  const revealClass = `transition-opacity duration-500 ${isFlightDone ? 'opacity-100' : 'opacity-0'}`;

  return (
    <div className="flex flex-col gap-6">
      <ol
        ref={waitForFlight}
        className={`flex flex-col gap-2 pt-4 ${FLIGHT_BOX_CLASS}`}
        style={flightStyle(PAGE_TRANSITION_NAMES.solutionBox)}
      >
        {lines.map(line => {
          const descriptor = line.iconDatum?.isEmptyIcon ? null : line.iconDatum?.descriptor;
          const label = stepLabel(line);
          const stepInfo = line.iconDatum?.compiledStepInfo;
          const isUnknownStep = !line.review && (!stepInfo || stepInfo.step === 'unknown');
          const startLineIndex = line.review?.kind === 'f2l' ? line.review.value.startLineIndex : line.index;
          const notes = line.review?.value.notes ?? [];
          const hasNotes = notes.length > 0;
          const hasMarks = notes.some(isMarkedNote);
          const hasGrade = hasNotes || (line.review?.value.category ?? null) !== null;
          const hasNonRotationMove = line.words.some(word => {
            const move = word.className === colorDict.move ? cube3x3.parseMove(word.text) : null;
            return move !== null && !cube3x3.isRotation(move);
          });
          const boxClass = 'min-w-0 rounded-sm rounded-tl-none border border-neutral-600 bg-primary-800';
          const headerClass = 'flex flex-row items-start gap-3 px-3';
          const headerStyle = { lineHeight: `${lineHeight}px` };
          const header = (
            <>
              <div
                className="min-w-0 grow ff-space-adjust text-[1.125rem] text-primary-100 wrap-break-word"
                style={flightStyle(lineTransitionName(line.index))}
              >
                <div className={hasMarks ? 'group-open/line:hidden' : ''}>
                  {line.words.map((word, wordIndex) => (
                    <Fragment key={wordIndex}>
                      {word.spaceBefore && ' '}
                      <span className={word.className}>{word.text}</span>
                    </Fragment>
                  ))}
                </div>
                {hasMarks && (
                  <div className="hidden group-open/line:block">
                    <MarkedMoves moves={listShownMoves(line)} notes={notes} isRevealed={isFlightDone} />
                  </div>
                )}
              </div>
              <div className={`flex shrink-0 flex-row items-center gap-2 ${revealClass}`} style={{ height: lineHeight }}>
                {line.review && hasGrade && <FeedbackLabel category={line.review.value.category} />}
                {isUnknownStep && hasNonRotationMove && (
                  <span className="font-medium whitespace-nowrap text-primary-400">Unknown step</span>
                )}
                <DropdownIcon className={`shrink-0 text-lg transition-transform duration-300 rotate-180 group-open/line:rotate-0 ${hasNotes ? '' : 'invisible'}`} />
              </div>
            </>
          );
          return (
            <li key={line.index} className="grid" style={{ gridTemplateColumns: `${iconWidth}px minmax(0, 1fr)` }}>
              <div style={descriptor ? flightStyle(iconTransitionName(line.index)) : undefined}>
                {descriptor && <StepIconSvg descriptor={descriptor} nameType={line.iconDatum?.compiledStepInfo?.nameType} />}
              </div>
              {hasNotes ? (
                <details
                  open={line.review?.value.category !== 'great'}
                  className={`group/line ${boxClass} transition-colors has-[>summary:hover]:border-neutral-500`}
                >
                  <summary
                    className={`${headerClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden text-neutral-500 hover:text-neutral-200 transition-colors`}
                    style={headerStyle}
                  >
                    {header}
                  </summary>
                  <div className={`border-t border-neutral-600 px-3 py-2 text-sm text-primary-200 ${revealClass}`}>
                    {label && <div className="font-medium text-primary-100">{label}</div>}
                    <LineReviewFeedback
                      review={line.review}
                      playingAlg={playingRequest?.lineIndex === line.index ? cube3x3.format(playingRequest.moves) : null}
                      isPlaybackFinished={playingRequest?.isFinished ?? false}
                      onPlay={moves => onPlay({ lineIndex: line.index, startLineIndex, moves })}
                      onStop={onStop}
                    />
                  </div>
                </details>
              ) : (
                <div className={`${boxClass} ${headerClass}`} style={headerStyle}>{header}</div>
              )}
            </li>
          );
        })}
      </ol>
      <section className={revealClass}>
        <h3 className="text-xl text-dark_accent font-medium">Key Takeaways</h3>
        {takeaways.notes.length > 0
          ? <FeedbackNotes notes={takeaways.notes} />
          : <p className="text-primary-200">Biggest concerns go here.</p>}
      </section>
    </div>
  );
}
