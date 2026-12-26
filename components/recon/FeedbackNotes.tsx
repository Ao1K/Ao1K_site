import { Fragment } from 'react';
import Link from 'next/link';
import { colorDict, FEEDBACK_CATEGORY_ORDER, type FeedbackCategory } from '../../utils/sharedConstants';
import type { RedundancyReview } from '../../composables/recon/redundantMoves';

export interface NoteLink {
  text: string;
  href: string;
}

export type NoteSegment = string | NoteLink;

export interface FeedbackNote {
  category: FeedbackCategory | null;
  text: string | readonly NoteSegment[];
  moveIndexes?: readonly number[];
}

interface MarkedNote extends FeedbackNote {
  moveIndexes: readonly number[];
}

export interface ShownMove {
  before: string;
  text: string;
  after: string;
  isFromEarlierLine: boolean;
}

interface Mark {
  category: FeedbackCategory | null;
  moveIndexes: readonly number[];
}

interface LetteredMark extends Mark {
  letter: string;
}

interface MoveRange {
  start: number;
  end: number;
}

interface Bracket<M extends Mark = LetteredMark> extends MoveRange {
  mark: M;
}

export interface ReviewFeedback {
  category: FeedbackCategory | null;
  notes: FeedbackNote[];
  redundancy?: RedundancyReview;
}

const NOTE_SYMBOLS: Record<FeedbackCategory, string> = {
  great: '++',
  good: '+',
  okay: '-',
  bad: '--',
};

const CATEGORY_COLOR_CLASSES: Record<FeedbackCategory, string> = {
  great: 'text-cube-blue',
  good: 'text-cube-green',
  okay: 'text-cube-orange',
  bad: 'text-cube-red',
};

const MARK_LETTERS = 'abcdefghijklmnopqrstuvwxyz';

const LINK_CLASSES = 'underline underline-offset-2 hover:text-primary-100';

const categoryRank = (category: FeedbackCategory | null) =>
  category ? FEEDBACK_CATEGORY_ORDER.indexOf(category) : FEEDBACK_CATEGORY_ORDER.length;

export const isMarkedNote = (note: FeedbackNote): note is MarkedNote => (note.moveIndexes?.length ?? 0) > 0;

const toSegments = (text: FeedbackNote['text']): readonly NoteSegment[] => (typeof text === 'string' ? [text] : text);

export const plainText = (text: FeedbackNote['text']) =>
  toSegments(text).map(segment => (typeof segment === 'string' ? segment : segment.text)).join('');

export function NoteText({ text }: { text: FeedbackNote['text'] }) {
  return toSegments(text).map((segment, index) => <NoteSegmentView key={index} segment={segment} />);
}

function NoteSegmentView({ segment }: { segment: NoteSegment }) {
  if (typeof segment === 'string') return segment;

  const isInternal = segment.href.startsWith('/');
  const linkView = isInternal ? (
    <Link href={segment.href} target="_blank" prefetch={false} className={LINK_CLASSES}>
      {segment.text}
    </Link>
  ) : (
    <a href={segment.href} target="_blank" rel="noopener noreferrer" className={LINK_CLASSES}>
      {segment.text}
    </a>
  );
  return linkView;
}

function MarkLetter({ mark: { category, letter } }: { mark: LetteredMark }) {
  return (
    <span className={`inline-grid size-3.5 shrink-0 place-items-center rounded-xs border border-current align-[0.125em] select-none ${category ? CATEGORY_COLOR_CLASSES[category] : ''}`}>
      <span className="block -translate-x-[0.5px] text-[0.65rem] leading-none font-medium [text-box:trim-both_ex_alphabetic]">{letter}</span>
    </span>
  );
}

function findBrackets<M extends Mark>(moveCount: number, marks: readonly M[]): Bracket<M>[] {
  return marks.flatMap(mark => {
    const brackets: Bracket<M>[] = [];
    for (let index = 0; index < moveCount; index++) {
      if (!mark.moveIndexes.includes(index)) continue;
      const last = brackets.at(-1);
      if (last?.end === index) last.end++;
      else brackets.push({ mark, start: index, end: index + 1 });
    }
    return brackets;
  });
}

function findUnbreakableRanges(moveCount: number, brackets: readonly MoveRange[]): MoveRange[] {
  const ranges: MoveRange[] = [];
  for (let index = 0; index < moveCount; index++) {
    const last = ranges.at(-1);
    const isInsideBracket = brackets.some(({ start, end }) => start < index && index < end);
    if (last && isInsideBracket) last.end++;
    else ranges.push({ start: index, end: index + 1 });
  }
  return ranges;
}

function stackMarksInRange<M extends Mark>({ start: rangeStart, end: rangeEnd }: MoveRange, brackets: readonly Bracket<M>[]): M[] {
  const marks = brackets.filter(({ start }) => start >= rangeStart && start < rangeEnd).map(({ mark }) => mark);
  return [...new Set(marks)].sort((a, b) => a.moveIndexes.length - b.moveIndexes.length);
}

function sortByDiagramPosition<M extends Mark>(moveCount: number, marks: readonly M[]): M[] {
  const brackets = findBrackets(moveCount, marks);
  const stacks = findUnbreakableRanges(moveCount, brackets).map(range => stackMarksInRange(range, brackets));
  const positions = marks.map(mark => ({
    mark,
    row: stacks.find(stack => stack.includes(mark))?.indexOf(mark) ?? 0,
    firstMove: Math.min(...mark.moveIndexes),
  }));
  return positions
    .sort((a, b) => a.row - b.row || a.firstMove - b.firstMove)
    .map(({ mark }) => mark);
}

const markColorClass = ({ category }: Mark) => (category ? CATEGORY_COLOR_CLASSES[category] : '');

interface MarkedMoveViewProps {
  move: ShownMove;
  index: number;
  range: MoveRange;
  brackets: readonly Bracket[];
  marksNarrowestFirst: readonly LetteredMark[];
  isRevealed: boolean;
}

// the four grid columns are: opening parentheses, move, closing parentheses, space. A bracket over an even number of moves
// has its center between two moves, so its letter goes in the space column.
function MarkedMoveView({ move, index, range, brackets, marksNarrowestFirst, isRevealed }: MarkedMoveViewProps) {
  const ownBrackets = brackets.filter(({ start, end }) => start <= index && index < end);
  const [worstMark] = ownBrackets
    .map(({ mark }) => mark)
    .sort((a, b) => categoryRank(b.category) - categoryRank(a.category));
  const restingColorClass = move.isFromEarlierLine ? 'text-neutral-400' : '';
  const moveColorClass = isRevealed && worstMark?.category ? markColorClass(worstMark) : restingColorClass;

  return (
    <span className="inline-grid pb-1" style={{ gridTemplateColumns: 'repeat(4, auto)', gridTemplateRows: '28px', gridAutoRows: '1rem' }}>
      <span className={colorDict.paren} style={{ gridArea: '1 / 1' }}>{move.before}</span>
      <span className={`transition-colors duration-500 ${moveColorClass}`} style={{ gridArea: '1 / 2' }}>{move.text}</span>
      <span className={colorDict.paren} style={{ gridArea: '1 / 3' }}>{move.after}</span>
      {index < range.end - 1 && <span className="whitespace-pre" style={{ gridArea: '1 / 4' }}>{' '}</span>}
      {ownBrackets.map(({ mark, start, end }) => {
        const isFirst = index === start;
        const isLast = index === end - 1;
        const moveCount = end - start;
        const isMiddle = index === start + Math.ceil(moveCount / 2) - 1;
        const letterColumn = moveCount % 2 === 1 ? 2 : 4;
        const row = marksNarrowestFirst.indexOf(mark) + 2;
        return (
          <Fragment key={mark.letter}>
            <span
              className={`mt-[3px] h-1 border-b border-current transition-opacity duration-500 ${markColorClass(mark)} ${isFirst ? 'border-l' : ''} ${isLast ? 'border-r' : ''} ${isRevealed ? 'opacity-60' : 'opacity-0'}`}
              style={{ gridRow: row, gridColumn: `${isFirst ? 2 : 1} / ${isLast ? 3 : 5}` }}
            />
            {isMiddle && (
              <span
                className={`relative z-10 flex h-3.5 w-0 justify-center justify-self-center transition-opacity duration-500 ${isRevealed ? 'opacity-100' : 'opacity-0'}`}
                style={{ gridRow: row, gridColumn: letterColumn }}
              >
                <span className="flex shrink-0 bg-primary-800"><MarkLetter mark={mark} /></span>
              </span>
            )}
          </Fragment>
        );
      })}
    </span>
  );
}

interface MarkedMovesProps {
  moves: readonly ShownMove[];
  notes: readonly FeedbackNote[];
  isRevealed: boolean;
}

export function MarkedMoves({ moves, notes, isRevealed }: MarkedMovesProps) {
  const { marks } = letterNotes(notes, moves.length);
  const brackets = findBrackets(moves.length, marks);
  const isEarlierLineMarked = brackets.some(({ start }) => moves[start].isFromEarlierLine);
  const shownRanges = findUnbreakableRanges(moves.length, brackets)
    .filter(({ start }) => isEarlierLineMarked || !moves[start].isFromEarlierLine);

  return shownRanges.map((range, rangeIndex) => {
    const marksNarrowestFirst = stackMarksInRange(range, brackets);
    return (
      <Fragment key={range.start}>
        {rangeIndex > 0 && ' '}
        <span className="isolate inline-block max-w-full">
          {moves.slice(range.start, range.end).map((move, offset) => (
            <MarkedMoveView
              key={offset}
              move={move}
              index={range.start + offset}
              range={range}
              brackets={brackets}
              marksNarrowestFirst={marksNarrowestFirst}
              isRevealed={isRevealed}
            />
          ))}
        </span>
      </Fragment>
    );
  });
}

function letterNotes(notes: readonly FeedbackNote[], moveCount: number) {
  const notesByCategory = notes.toSorted((a, b) => categoryRank(a.category) - categoryRank(b.category));
  const unorderedMarks = notesByCategory.filter(isMarkedNote).map(note => ({ note, category: note.category, moveIndexes: note.moveIndexes }));
  const marks = sortByDiagramPosition(moveCount, unorderedMarks)
    .map((mark, index) => ({ ...mark, letter: MARK_LETTERS[index] }));
  const remainingMarkedNotes = marks.map(({ note }) => note).values();
  const sortedNotes: FeedbackNote[] = notesByCategory.map(note => (isMarkedNote(note) ? remainingMarkedNotes.next().value! : note));
  return { marks, sortedNotes };
}

export default function FeedbackNotes({ notes, moveCount = 0 }: { notes: readonly FeedbackNote[]; moveCount?: number }) {
  const { marks, sortedNotes } = letterNotes(notes, moveCount);

  return (
    <ul className="pl-1">
      {sortedNotes.map(note => {
        const { category, text } = note;
        const mark = marks.find(candidate => candidate.note === note);
        return (
          <li key={plainText(text)} className="flex flex-row gap-1.5">
            <span className={`w-[2ch] shrink-0 text-right font-medium ${category ? CATEGORY_COLOR_CLASSES[category] : ''}`}>
              {category && NOTE_SYMBOLS[category]}
            </span>
            <span>
              {mark && <><MarkLetter mark={mark} />{' '}</>}
              <NoteText text={text} />
            </span>
          </li>
        );
      })}
    </ul>
  );
}

const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  great: 'Great',
  good: 'Good',
  okay: 'Okay',
  bad: 'Needs work',
};

export function FeedbackLabel({ category }: { category: FeedbackCategory | null }) {
  const colorClass = category ? CATEGORY_COLOR_CLASSES[category] : 'text-neutral-400';
  return (
    <span className={`font-medium whitespace-nowrap ${colorClass}`}>
      {category ? CATEGORY_LABELS[category] : 'Unknown'}
    </span>
  );
}
