import type { FeedbackNote } from '../../components/recon/FeedbackNotes';
import type { FeedbackCategory } from '../../utils/sharedConstants';
import type { Move3x3 } from '../../utils/parser/cube3x3';
import { isFreePair, PAIR_CHOICE_FEATURES, pairKeyOf, rankF2LPairs, SHORT_ALG_TURNS, trainedWeights, type PairChoiceFeatureValues, type RankedPair } from './f2lPairChoice';
import type { F2LScoreIndex } from './f2lPairLookup';
import type { Facelets } from './faceletCube';
import { LESSON_URLS } from './lessonLinks';

export interface PairChoiceReason {
  value: number;
  text: FeedbackNote['text'];
}

export interface PairComparison {
  mainReasons: FeedbackNote['text'][];
  allReasons: PairChoiceReason[];
  total: number;
}

export interface SuggestedPair {
  pairColors: [string, string];
  moves: Move3x3[];
  comparisonWithUser: PairComparison;
}

export interface PairChoiceReview {
  category: FeedbackCategory;
  headline: string;
  suggestedPairs: SuggestedPair[];
  comparisonWithRunnerUp: PairComparison | null;
}

type WeakerChoiceCategory = Exclude<FeedbackCategory, 'great'>;

interface MainReasonRule {
  features: readonly (keyof PairChoiceFeatureValues)[];
  explain: (better: PairChoiceFeatureValues, other: PairChoiceFeatureValues) => FeedbackNote['text'] | null;
}

const CLEARLY_BETTER_PROBABILITY = 0.8;
const CLOSE_CALL_RATIO = 0.5;
const MIN_SUGGESTED_PROBABILITY = 0.4;
const MIN_MAIN_REASON_VALUE = 0.1;
const MAX_MAIN_REASONS = 3;
const MIN_NOTICEABLE_SECONDS = 0.05;
const MIN_SHOWN_VALUE = 0.005;
const WEAKER_CHOICE_HEADLINES: Record<WeakerChoiceCategory, string> = {
  good: 'Another pair looks slightly better to solve first:',
  okay: 'Another pair looks better to solve first:',
  bad: 'Another pair definitely looks better to solve first:',
};

const countStuckPieces = (values: PairChoiceFeatureValues) =>
  values.cornerInOwnSlot + values.cornerInOtherSlot + values.edgeInOwnSlot + values.edgeInOtherSlot;
const countVisibleStickers = (values: PairChoiceFeatureValues) => values.cornerStickersVisible + values.edgeStickersVisible;
const countOpenFrontSlots = (values: PairChoiceFeatureValues) => values.frontRightOpenAfter + values.frontLeftOpenAfter;

const MAIN_REASON_RULES: readonly MainReasonRule[] = [
  {
    features: ['seconds', 'rotations', 'isShort'],
    explain: (better, other) => {
      if (other.seconds - better.seconds >= MIN_NOTICEABLE_SECONDS) return 'Faster to solve';
      return better.isShort > other.isShort ? 'Has a shorter solution' : null;
    },
  },
  {
    features: ['cornerStickersVisible', 'edgeStickersVisible', 'cornerAtTopFront'],
    explain: (better, other) => countVisibleStickers(better) > countVisibleStickers(other) ? 'Easier to see without turning or tilting' : null,
  },
  {
    features: ['averageVisibleDuringPreviousStep', 'inTopLayerBeforePreviousStep'],
    explain: (better, other) =>
      better.averageVisibleDuringPreviousStep > other.averageVisibleDuringPreviousStep ? 'Easier to see during the previous step' : null,
  },
  {
    features: ['cornerInOwnSlot', 'cornerInOtherSlot', 'edgeInOwnSlot', 'edgeInOtherSlot'],
    explain: (better, other) => {
      if (countStuckPieces(better) >= countStuckPieces(other)) return null;
      return countStuckPieces(better) === 0 ? 'Both pieces are in the top layer' : 'Fewer pieces are stuck in slots';
    },
  },
  {
    features: ['edgeIsBad', 'badF2LEdgeChange'],
    explain: (better, other) =>
      better.edgeIsBad < other.edgeIsBad ? ['Has a ', { text: 'good edge', href: LESSON_URLS.eoPairChoice }] : null,
  },
  {
    features: ['piecesTakenOut', 'piecesPutIn'],
    explain: (better, other) => better.piecesPutIn < other.piecesPutIn ? 'Puts fewer pieces from other pairs into slots' : null,
  },
  {
    features: ['endsFrontRight', 'endsFrontLeft', 'endsBackRight', 'frontRightOpenAfter', 'frontLeftOpenAfter', 'backRightOpenAfter', 'leavesDiagonalSlots'],
    explain: (better, other) => {
      if (better.leavesDiagonalSlots < other.leavesDiagonalSlots) return 'Avoids leaving diagonal slots open';
      return countOpenFrontSlots(better) > countOpenFrontSlots(other) ? 'Keeps more front slots open' : null;
    },
  },
];

const roundAmount =(difference: number) => Number(Math.abs(difference).toPrecision(2));
const countDifference = (difference: number, noun: string) =>
  `${roundAmount(difference)} ${difference > 0 ? 'more' : 'fewer'} ${noun}${roundAmount(difference) === 1 ? '' : 's'}`;

const DESCRIBE_DIFFERENCE: Record<keyof PairChoiceFeatureValues, (difference: number) => FeedbackNote['text']> = {
  seconds: difference => `About ${roundAmount(difference)} seconds ${difference < 0 ? 'faster' : 'slower'} to solve`,
  rotations: difference => `Solution has ${countDifference(difference, 'rotation')}`,
  isShort: difference => `Solution is ${difference > 0 ? `${SHORT_ALG_TURNS} moves or fewer` : `longer than ${SHORT_ALG_TURNS} moves`}`,
  cornerStickersVisible: difference => `${countDifference(difference, 'corner sticker')} visible without turning or tilting`,
  edgeStickersVisible: difference => `${countDifference(difference, 'edge sticker')} visible without turning or tilting`,
  cornerAtTopFront: difference => `Corner ${difference > 0 ? 'is' : `isn't`} at the front of the top layer`,
  cornerInOwnSlot: difference => `Corner ${difference > 0 ? 'is' : `isn't`} stuck in its own slot`,
  cornerInOtherSlot: difference => `Corner ${difference > 0 ? 'is' : `isn't`} stuck in another pair's slot`,
  edgeInOwnSlot: difference => `Edge ${difference > 0 ? 'is' : `isn't`} stuck in its own slot`,
  edgeInOtherSlot: difference => `Edge ${difference > 0 ? 'is' : `isn't`} stuck in another pair's slot`,
  edgeIsBad: difference => ['Has a ', { text: difference > 0 ? 'bad edge' : 'good edge', href: LESSON_URLS.eoPairChoice }],
  piecesTakenOut: difference => `Takes ${countDifference(difference, 'piece')} from other pairs out of slots`,
  piecesPutIn: difference => `Puts ${countDifference(difference, 'piece')} from other pairs into slots`,
  badF2LEdgeChange: difference => `Leaves ${countDifference(difference, 'bad F2L edge')}`,
  endsFrontRight: difference => `${difference > 0 ? 'Ends' : `Doesn't end`} in the front-right slot`,
  endsFrontLeft: difference => `${difference > 0 ? 'Ends' : `Doesn't end`} in the front-left slot`,
  endsBackRight: difference => `${difference > 0 ? 'Ends' : `Doesn't end`} in the back-right slot`,
  frontRightOpenAfter: difference => `${difference > 0 ? 'Leaves' : `Doesn't leave`} the front-right slot open`,
  frontLeftOpenAfter: difference => `${difference > 0 ? 'Leaves' : `Doesn't leave`} the front-left slot open`,
  backRightOpenAfter: difference => `${difference > 0 ? 'Leaves' : `Doesn't leave`} the back-right slot open`,
  leavesDiagonalSlots: difference => `${difference > 0 ? 'Leaves' : 'Avoids leaving'} diagonal slots open`,
  averageVisibleDuringPreviousStep: difference => `${countDifference(difference, 'sticker')} visible on average during the previous step`,
  inTopLayerBeforePreviousStep: difference => `${countDifference(difference, 'piece')} in the top layer before the previous step`,
};

const readFeatures = ({ alg, position, previousStep }: RankedPair): PairChoiceFeatureValues => ({ ...alg, ...position, ...previousStep });

function comparePairs(better: RankedPair, other: RankedPair): PairComparison {
  const betterValues = readFeatures(better);
  const otherValues = readFeatures(other);
  const terms = PAIR_CHOICE_FEATURES.map(feature => {
    const difference = betterValues[feature] - otherValues[feature];
    return { feature, difference, value: trainedWeights[feature] * difference };
  });
  const sumValues = (features: readonly (keyof PairChoiceFeatureValues)[]) =>
    terms.filter(({ feature }) => features.includes(feature)).reduce((sum, { value }) => sum + value, 0);

  return {
    mainReasons: MAIN_REASON_RULES
      .map(({ features, explain }) => ({ value: sumValues(features), text: explain(betterValues, otherValues) }))
      .filter(({ value }) => value >= MIN_MAIN_REASON_VALUE)
      .sort((a, b) => b.value - a.value)
      .map(({ text }) => text)
      .filter(text => text !== null)
      .slice(0, MAX_MAIN_REASONS),
    allReasons: terms
      .filter(({ value }) => Math.abs(value) >= MIN_SHOWN_VALUE)
      .sort((a, b) => b.value - a.value)
      .map(({ feature, difference, value }) => ({ value, text: DESCRIBE_DIFFERENCE[feature](difference) })),
    total: sumValues(PAIR_CHOICE_FEATURES),
  };
}

function gradeWeakerChoice(best: RankedPair, user: RankedPair): WeakerChoiceCategory {
  if (user.probability >= best.probability * CLOSE_CALL_RATIO) return 'good';
  const areBothFree = isFreePair(best) && isFreePair(user);
  return best.probability >= CLEARLY_BETTER_PROBABILITY && !areBothFree ? 'bad' : 'okay';
}

function writeWeakerChoiceHeadline(category: WeakerChoiceCategory, suggestions: readonly RankedPair[], user: RankedPair): string {
  const missedFreePairCount = isFreePair(user) || category === 'good' ? 0 : suggestions.filter(isFreePair).length;
  if (suggestions.length === 1) return missedFreePairCount === 1 ? 'Missed a free pair:' : WEAKER_CHOICE_HEADLINES[category];
  if (missedFreePairCount === suggestions.length) return 'Missed free pairs:';
  return `Other pairs look better to solve first${missedFreePairCount > 0 ? ', including a free pair' : ''}:`;
}

export function reviewPairChoice(
  facelets: Facelets,
  solvedPair: string,
  index: F2LScoreIndex,
  previousMoves: readonly Move3x3[],
): PairChoiceReview | null {
  const rankedPairs = rankF2LPairs(facelets, index, previousMoves);
  const user = rankedPairs.find(({ pairColors }) => pairKeyOf(pairColors) === solvedPair);
  if (!user || rankedPairs.length < 2) return null;

  const [best, runnerUp] = rankedPairs;
  if (best === user) {
    return { category: 'great', headline: 'Best pair to solve here', suggestedPairs: [], comparisonWithRunnerUp: comparePairs(best, runnerUp) };
  }

  const category = gradeWeakerChoice(best, user);
  const suggestions = rankedPairs.filter(pair => pair === best || (pair !== user && pair.probability >= MIN_SUGGESTED_PROBABILITY));

  return {
    category,
    headline: writeWeakerChoiceHeadline(category, suggestions, user),
    suggestedPairs: suggestions.map(pair => ({
      pairColors: pair.pairColors,
      moves: pair.moves,
      comparisonWithUser: comparePairs(pair, user),
    })),
    comparisonWithRunnerUp: null,
  };
}
