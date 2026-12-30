import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  CLASSIFICATION_LABELS,
  formatVersionScope,
  type ArticleSummary,
  type ExcerptSegment,
} from '@iqz-kb/shared';
import { cn } from '../lib/cn';
import { useResultCursor } from '../lib/result-cursor';
import { RelativeTime } from './ui/relative-time';
import { STATUS_BADGE_VARIANT } from '../lib/lookups';
import { ClassificationBadge } from './ClassificationBadge';
import { Excerpt } from './Excerpt';
import { TagChips } from './TagChips';
import { Badge } from './ui/badge';

/**
 * The success rate is the single most important number on this card. It is
 * what separates a fix that has been proven by other developers from one
 * that merely looks plausible.
 */
export function SuccessRate({
  worked,
  total,
}: {
  worked: number;
  total: number;
}) {
  if (total === 0) {
    return (
      <span
        className="text-2xs text-muted-foreground italic"
        title="No developer has confirmed this fix yet"
      >
        Unverified
      </span>
    );
  }

  const ratio = Math.round((worked / total) * 100);

  return (
    <span
      className={cn(
        'tabular text-2xs font-medium',
        ratio >= 80 && 'text-success',
        ratio >= 50 && ratio < 80 && 'text-warning',
        ratio < 50 && 'text-destructive',
      )}
      title={`${worked} of ${total} developers confirmed this fix`}
    >
      {worked}/{total} confirmed
    </span>
  );
}

/**
 * A result row.
 *
 * The chrome belongs to the container, not to the row: a list of results
 * is a single bordered surface with hairline dividers, the way a console
 * renders a table, rather than a stack of separate floating cards.
 */
export function ArticleCard({
  article,
  onOpen,
  actions,
  className,
}: {
  article: ArticleSummary;
  onOpen?: () => void;
  /**
   * What the reader can do with this result where it sits: the verdict
   * and the copy, on the search page. Left out where a row is only a
   * listing.
   */
  actions?: ReactNode;
  /** Applied to the row, so a grouped list can indent it under its parent. */
  className?: string;
}) {
  /**
   * The excerpt, as the pieces it is made of.
   *
   * A search result arrives already split into the words that matched and
   * the words around them. Anything else has only the symptom, which is
   * one unmatched piece.
   */
  const excerpt: ExcerptSegment[] =
    article.headline ?? (article.symptom ? [{ text: article.symptom, matched: false }] : []);

  /**
   * Whether the keyboard cursor is on this row.
   *
   * The card asks the cursor store rather than the other way round: the
   * cursor is about one row of many, and a card that has to be told it
   * is selected is a card that has to be told every time the cursor
   * moves.
   */
  const selected = useResultCursor((state) => state.selectedId === article.id);

  return (
    <article
      onClick={onOpen}
      data-kb-result={article.id}
      data-kb-selected={selected ? 'true' : undefined}
      className={cn(
        'group flex items-start gap-4 px-4 py-3 transition-colors duration-100 hover:bg-muted/50',
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Link
            to={`/articles/${article.slug}`}
            state={{ status: article.status }}
            data-kb-result-link
            className="truncate text-[0.8125rem] font-semibold text-foreground group-hover:text-primary"
            onClick={(event) => event.stopPropagation()}
          >
            {article.title}
          </Link>
          {article.status !== 'published' && (
            <Badge variant={STATUS_BADGE_VARIANT[article.status]}>{article.status}</Badge>
          )}
        </div>

        {/*
          A redacted excerpt says so, rather than showing nothing.

          An empty line reads as an article with no symptom recorded, and
          the reader would go looking for a bug that is not there. Naming
          the classification tells them the article is still there, only
          the text is being held back.
        */}
        {article.excerptRestricted ? (
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground italic">
            Excerpt withheld: this article is classified as{' '}
            {CLASSIFICATION_LABELS[article.classification].toLowerCase()}.
          </p>
        ) : (
          excerpt.length > 0 && (
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              <Excerpt segments={excerpt} />
            </p>
          )
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-2xs text-muted-foreground">
          <SuccessRate worked={article.workedCount} total={article.totalCount} />
          {article.versionScope && (
            <span className="font-mono" title="Versions this fix was verified against">
              {formatVersionScope(article.versionScope)}
            </span>
          )}
          {article.tags.length > 0 && <TagChips tags={article.tags} limit={4} />}
        </div>

        {actions}
      </div>

      <div className="hidden w-36 shrink-0 flex-col items-end gap-1.5 text-2xs sm:flex">
        <ClassificationBadge classification={article.classification} compact />
        <RelativeTime
          value={article.updatedAt}
          className="tabular text-muted-foreground"
        />
      </div>
    </article>
  );
}
