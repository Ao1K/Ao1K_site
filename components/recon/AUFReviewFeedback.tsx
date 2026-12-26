import type { AUFReview } from '../../composables/recon/aufReview';
import FeedbackNotes from './FeedbackNotes';

export default function AUFReviewFeedback({ review }: { review: AUFReview }) {
  return (
    <div className="flex flex-col gap-2">
      <FeedbackNotes notes={review.notes} moveCount={review.redundancy.moves.length} />
    </div>
  );
}
