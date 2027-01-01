import { formatVersionScope, STALE_AFTER_DAYS, type Article } from '../../shared';
import { ClassificationBadge } from '../ClassificationBadge';
import { TagChips } from '../TagChips';
import { SuccessRate } from '../ArticleCard';
import { Badge } from '../ui/badge';
import { RelativeTime } from '../ui/relative-time';
import { STATUS_BADGE_VARIANT } from '../../lib/lookups';

/**
 * The header of an article: what it is, how it is classified, and how
 * well its fix has held up.
 */
export function ArticleHeader({
  article,
  clientName,
  ageInDays,
}: {
  article: Article;
  /** The client's display name, resolved from the loaded list. */
  clientName?: string;
  /** How long ago the article was last touched, in days. */
  ageInDays: number;
}) {
  /**
   * The staleness hint. An article that has not been touched for a long
   * time and was verified against specific versions may no longer apply.
   */
  const staleHint = ageInDays > STALE_AFTER_DAYS && article.versionScope;

  /**
   * The version scope, as it is read rather than as it is stored.
   *
   * It is stored comma separated, because that is the form a person
   * types. It is shown with a dot, because this is a line of metadata
   * set small and a row of commas is hard to read there.
   */
  const versionScope = formatVersionScope(article.versionScope);

  return (
    <header className="mb-5">
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        <ClassificationBadge classification={article.classification} />
        {article.status !== 'published' && (
          <Badge variant={STATUS_BADGE_VARIANT[article.status]}>{article.status}</Badge>
        )}
        {clientName && <Badge variant="neutral">{clientName}</Badge>}
      </div>

      {/*
        The title and the metadata line are set by the reading-mode
        rules in `index.css`: in reading mode the title has to hold the
        eye and the metadata under it has to be readable without
        competing with the body.
      */}
      <h1 className="article-title mb-3 text-2xl font-semibold tracking-tight text-foreground">
        {article.title}
      </h1>

      <div className="article-meta flex flex-wrap items-center gap-x-4 gap-y-1 text-2xs text-muted-foreground">
        {/*
          How well the fix has held up is a statement about readers, and
          a draft has had no readers: it is not published, so nobody has
          found it, tried it or confirmed it. The rate is left off, rather
          than shown as "Unverified", because a draft is not unverified: it
          has simply not been tried.
        */}
        {article.status !== 'draft' && (
          <SuccessRate worked={article.workedCount} total={article.totalCount} />
        )}
        <RelativeTime value={article.updatedAt} prefix="updated " />
        {article.authorName && <span>by {article.authorName}</span>}
        {versionScope && (
          <span title="Versions this fix was verified against" className="font-mono">
            {versionScope}
          </span>
        )}
      </div>

      {article.tags.length > 0 && (
        <div className="mt-3">
          <TagChips tags={article.tags} />
        </div>
      )}

      {staleHint && (
        <div className="mt-4 rounded-card border border-warning/40 bg-warning/5 px-4 py-2.5 text-xs text-foreground">
          This article has not been updated in {Math.round(ageInDays / 30)} months and was verified
          against {versionScope}. Check that it still applies.
        </div>
      )}
    </header>
  );
}
