import type { ArticleSummary } from '@iqz-kb/shared';
import { CopyFixButton } from './article/CopyFixButton';
import { VerifyFixButtons } from './article/VerifyFixButtons';

/**
 * What a reader can do with a fix without opening it.
 *
 * Two things happen in the result list rather than on the article: the
 * verdict on a fix they have just tried, and taking the fix with them.
 * Both are things a developer does with the list in front of them, and
 * both are one click here against a page load there.
 */
export function ResultActions({ article }: { article: ArticleSummary }) {
  return (
    // The card opens the article when it is clicked, so a click on these
    // controls stops here instead of counting as an open.
    <div
      className="mt-2 flex flex-wrap items-center gap-2"
      onClick={(event) => event.stopPropagation()}
    >
      <VerifyFixButtons article={article} />
      <CopyFixButton article={article} />
    </div>
  );
}
