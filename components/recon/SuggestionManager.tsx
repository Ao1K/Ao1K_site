import React, { useImperativeHandle, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';

import type { Algset, Suggestion } from '../../composables/recon/SimpleCubeInterpreter';
import type { CrossSuggestionDetails } from '../../composables/recon/crossAutocomplete';
import { MAX_SHOWN_SUGGESTIONS } from '../../composables/recon/suggestionRanking';
import { cube3x3 } from '../../utils/parser/cube3x3';
import { SuggestionBox } from './SuggestionBox';
import { SuggestionGhost } from './SuggestionGhost';
import { colorDict } from '../../utils/sharedConstants';

export interface SuggestionFilterClasses {
  comment: string;
  move: string;
  space: string;
  paren: string;
  rep: string;
}

export type SuggestionType = Algset | 'cross';

export interface SuggestionManagerHandle {
  // re-show after the user dismissed with Esc (used by Tab)
  canShowSuggestion: () => boolean;
  // a ghost is visible with text left to type (used by Tab)
  canAcceptSuggestion: () => boolean;
  isShowing: () => boolean;
  showSuggestion: () => void;
  dismissSuggestion: () => void;
  // the exact text the editor should append when the suggestion is accepted (includes a
  // leading space when one is needed, so the editor inserts it verbatim).
  getAcceptText: () => string | null;
  // ghost anchor box (relative to the overlay) for aligning the ghost. kept in the manager
  // so updating it re-renders only the ghost, never the editor's contentEditable.
  updateCaretAnchor: (anchor: CaretAnchor) => void;
  setSuggestions: (suggestions: Suggestion[], lineIndex: number | null) => void;
  clearSuggestions: (types: ReadonlySet<SuggestionType>) => void;
  getSuggestionLineIndex: () => number | null;
}

interface CaretAnchor {
  lineIndex: number;
  left: number;
  top: number;
  height: number;
}

interface SuggestionState {
  suggestions: Suggestion[];
  lineIndex: number | null;
}

interface SuggestionFilterInput {
  suggestions?: Suggestion[];
  lineHtml?: string;
}

interface FilteredSuggestionItem {
  suggestion: Suggestion;
  originalIndex: number;
}

interface SuggestionManagerProps {
  name: string;
  lines: string[];
  overlayElement: HTMLElement | null;
  topOffset: number;
  leftOffset: number;
  showTabHint: boolean;
  onAccept: (acceptText: string) => void;
  onReject: () => void;
  ref?: Ref<SuggestionManagerHandle>;
}

const buildSuggestionSignature = (suggestions?: Suggestion[]) =>
  suggestions?.map((suggestion) => cube3x3.format(suggestion.moves)).join('|') || '';

const lineHasComments = (lineHtml = '', commentClass: string) =>
  lineHtml.includes(`class="${commentClass}"`);

/**
 * The visible text of a painted line: strip the markup and normalize the entities the
 * editor can leave behind. This is the source of truth for matching suggestions and for
 * positioning the ghost, so the spacing it shows always matches what's actually typed.
 */
const getLineText = (lineHtml = ''): string =>
  lineHtml
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

/**
 * The portion of a suggestion still left to type, given the text already on the line.
 * Because it's a raw suffix of the alg, a leading space (when the typed text doesn't end
 * with one) comes for free, and no space is added when the line already ends with one.
 * Returns '' when the typed text isn't a prefix of the alg.
 */
const resolvePrefixRemaining = (suggestionAlg: string, visibleText: string): string =>
  suggestionAlg.startsWith(visibleText) ? suggestionAlg.slice(visibleText.length) : '';

const resolveAppendedRemaining = (suggestionAlg: string, visibleText: string): string =>
  visibleText === '' || /\s$/.test(visibleText) ? suggestionAlg : ` ${suggestionAlg}`;

const resolveCrossRemaining = (suggestion: Suggestion, cross: CrossSuggestionDetails, visibleText: string): string => {
  const { lastInputMoveMerge } = cross;
  if (!lastInputMoveMerge) return resolveAppendedRemaining(cube3x3.format(suggestion.moves), visibleText);
  if (!visibleText.endsWith(lastInputMoveMerge.inputMove)) return '';
  const remainingText = cube3x3.format(lastInputMoveMerge.remainingMoves);
  return remainingText ? `${lastInputMoveMerge.suffix} ${remainingText}` : lastInputMoveMerge.suffix;
};

const resolveRemaining = (suggestion: Suggestion, visibleText: string): string =>
  suggestion.cross
    ? resolveCrossRemaining(suggestion, suggestion.cross, visibleText)
    : resolvePrefixRemaining(cube3x3.format(suggestion.moves), visibleText);

const NO_REGION = -2;

const isBlankLine = (lineHtml = '') => getLineText(lineHtml).trim() === '';

const buildRegionOfLine = (lines: string[]) => {
  const regionByLine: number[] = [];

  let anchor = -1;
  lines.forEach((lineHtml, lineIndex) => {
    regionByLine[lineIndex] = anchor;
    if (!isBlankLine(lineHtml)) anchor = lineIndex;
  });

  return (lineIndex: number) => regionByLine[lineIndex] ?? NO_REGION;
};

const filterSuggestionsForDisplay = ({
  suggestions,
  lineHtml,
}: SuggestionFilterInput): FilteredSuggestionItem[] | undefined => {
  if (lineHasComments(lineHtml, colorDict['comment'])) {
    return undefined;
  }

  const visibleText = getLineText(lineHtml);

  return suggestions
    ?.map((suggestion, originalIndex) => ({ suggestion, originalIndex }))
    .filter(({ suggestion }) => resolveRemaining(suggestion, visibleText).trim().length > 0)
    .slice(0, MAX_SHOWN_SUGGESTIONS);
};

export function SuggestionManager({
  name,
  lines,
  overlayElement,
  topOffset,
  leftOffset,
  showTabHint,
  onAccept,
  onReject,
  ref,
}: SuggestionManagerProps) {
  const [{ suggestions, lineIndex: suggestionLineIndex }, setSuggestionState] = useState<SuggestionState>({
    suggestions: [],
    lineIndex: null,
  });
  // the only genuine state: which suggestion is highlighted, and whether Esc was pressed.
  const [selectedOriginalIndex, setSelectedOriginalIndex] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  // the caret's line and the ghost's position, set by the editor. Kept here so updating them re-renders the manager instead of the editor.
  const [caretAnchor, setCaretAnchor] = useState<CaretAnchor>({ lineIndex: 0, left: 0, top: 0, height: 0 });
  const activeLineIndex = caretAnchor.lineIndex;

  // suggestions are only valid in the region they were generated for; in any other region
  // they're stale (e.g. backspacing onto an earlier line whose suggestions were never recomputed).
  const regionOfLine = buildRegionOfLine(lines);
  const activeRegionId = regionOfLine(activeLineIndex);
  const activeLineHtml = lines[activeLineIndex] ?? '';
  const suggestionsApplyToActiveRegion = suggestionLineIndex !== null
    && regionOfLine(suggestionLineIndex) === activeRegionId;

  const filteredSuggestions = name === 'solution' && suggestionsApplyToActiveRegion
    ? filterSuggestionsForDisplay({
        suggestions,
        lineHtml: activeLineHtml,
      })
    : undefined;

  // reset selection + dismissal when the suggestion set changes (by content, not identity).
  const signature = buildSuggestionSignature(suggestions);
  const prevSignatureRef = useRef(signature);
  if (prevSignatureRef.current !== signature) {
    prevSignatureRef.current = signature;
    setSelectedOriginalIndex(null);
    setDismissed(false);
  }

  // a dismissal belongs to the region it was made in, so it survives moving between the blank
  // lines of that region, and clears once the caret leaves it.
  const prevRegionIdRef = useRef(activeRegionId);
  if (prevRegionIdRef.current !== activeRegionId) {
    prevRegionIdRef.current = activeRegionId;
    setDismissed(false);
  }

  const selectedItem = filteredSuggestions?.find((item) => item.originalIndex === selectedOriginalIndex)
    ?? filteredSuggestions?.[0];
  const remaining = selectedItem ? resolveRemaining(selectedItem.suggestion, getLineText(activeLineHtml)) : '';

  const shouldShow = name === 'solution'
    && !!filteredSuggestions?.length
    && !dismissed
    && !!remaining;

  useImperativeHandle(ref, () => ({
    canShowSuggestion: () => dismissed && !!filteredSuggestions?.length,
    canAcceptSuggestion: () => shouldShow && !!remaining,
    isShowing: () => shouldShow,
    showSuggestion: () => setDismissed(false),
    dismissSuggestion: () => setDismissed(true),
    getAcceptText: () => (shouldShow && remaining ? remaining : null),
    updateCaretAnchor: setCaretAnchor,
    setSuggestions: (next: Suggestion[], nextLineIndex: number | null) => {
      setSuggestionState((prev) =>
        prev.lineIndex === nextLineIndex && buildSuggestionSignature(prev.suggestions) === buildSuggestionSignature(next)
          ? prev
          : { suggestions: next, lineIndex: nextLineIndex },
      );
    },
    clearSuggestions: (types: ReadonlySet<SuggestionType>) => {
      setSuggestionState((prev) => {
        const keptSuggestions = prev.suggestions.filter((suggestion) => {
          const type = suggestion.cross ? 'cross' : suggestion.algset;
          return !type || !types.has(type);
        });
        return keptSuggestions.length === prev.suggestions.length ? prev : { ...prev, suggestions: keptSuggestions };
      });
    },
    getSuggestionLineIndex: () => suggestionLineIndex,
  }));

  const acceptByOriginalIndex = (originalIndex: number) => {
    const item = filteredSuggestions?.find((entry) => entry.originalIndex === originalIndex);
    if (!item) return;

    const acceptText = resolveRemaining(item.suggestion, getLineText(activeLineHtml));
    if (!acceptText) return;

    onAccept(acceptText);
  };

  if (!shouldShow || !filteredSuggestions) {
    return null;
  }

  return (
    <>
      {overlayElement && createPortal(
        <SuggestionBox
          suggestions={filteredSuggestions}
          selectedOriginalIndex={selectedItem?.originalIndex ?? null}
          topOffset={topOffset}
          leftOffset={leftOffset}
          onSelect={(index) => setSelectedOriginalIndex(index)}
          onAccept={acceptByOriginalIndex}
          onReject={onReject}
        />,
        overlayElement,
      )}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <SuggestionGhost
          remaining={remaining}
          showTabHint={showTabHint}
          left={caretAnchor.left}
          top={caretAnchor.top}
          height={caretAnchor.height}
        />
      </div>
    </>
  );
}
