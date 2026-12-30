import { useState } from 'react';
import { formatVersionScope, type Article, type ArticleRevision } from '@iqz-kb/shared';
import { ClassificationBadge } from '../ClassificationBadge';
import { SuccessRate } from '../ArticleCard';
import { Badge } from '../ui/badge';
import { CardShell, Detail } from '../ui/section';
import { formatDate } from '../../lib/format';
import { RelativeTime } from '../ui/relative-time';
import { STATUS_BADGE_VARIANT } from '../../lib/lookups';

/**
 * The metadata rail.
 *
 * Everything about the article that is not its body: how it is
 * classified, where it came from, who wrote it, and how it has held up.
 */
export function ArticleSidebar({
  article,
  clientName,
  projectName,
  revisions,
}: {
  article: Article;
  clientName?: string;
  projectName?: string;
  revisions: ArticleRevision[] | undefined;
}) {
  /**
   * The views, as they were when the page opened.
   *
   * A view is counted in the background, so the number on the page is the
   * number that was there when the reader arrived, and it stays there
   * while they read. The article is fetched again whenever something
   * about it changes, and a number that moves under the reader's hand is
   * a number nobody trusts.
   *
   * The rail is keyed on the article's id, so opening another article
   * starts the count afresh.
   */
  const [views] = useState(article.viewCount);

  /**
   * Whether this article is still a draft.
   *
   * The numbers that count readers are left off a draft. A draft is not
   * in the search index, so nobody arrives at it by looking for it, and
   * a view count on a draft is a count of the people working on it.
   * There is nothing to confirm either, because a fix that has not been
   * published has not been tried by anybody, and the history of a draft
   * is the history of the writing of it rather than a record anybody
   * needs to read.
   */
  const isDraft = article.status === 'draft';

  return (
    <>
      <CardShell title="Details">
        <dl className="divide-y divide-border">
          <Detail label="Classification">
            <ClassificationBadge classification={article.classification} compact />
          </Detail>
          <Detail label="Status">
            <Badge variant={STATUS_BADGE_VARIANT[article.status]}>{article.status}</Badge>
          </Detail>
          <Detail label="Client">
            {article.clientId ? (clientName ?? article.clientId) : 'Cross-client'}
          </Detail>
          <Detail label="Project">
            {article.projectId ? (projectName ?? article.projectId) : 'None'}
          </Detail>
          <Detail label="Verified against">
            {article.versionScope ? (
              <span className="font-mono">{formatVersionScope(article.versionScope)}</span>
            ) : (
              'None'
            )}
          </Detail>
          <Detail label="Author">{article.authorName ?? 'None'}</Detail>
          <Detail label="Last updated">{formatDate(article.updatedAt)}</Detail>
          <Detail label="Created">{formatDate(article.createdAt)}</Detail>
          {!isDraft && (
            <Detail label="Views">
              <span className="tabular">{views}</span>
            </Detail>
          )}
          {!isDraft && (
            <Detail label="Confirmed">
              <SuccessRate worked={article.workedCount} total={article.totalCount} />
            </Detail>
          )}
        </dl>
      </CardShell>

      {!isDraft && (
        <CardShell
          title="Version history"
          action={
            <span className="tabular text-2xs text-muted-foreground">
              {revisions?.length ?? 0}
            </span>
          }
        >
          {revisions && revisions.length === 0 && (
            <p className="px-3 py-2.5 text-2xs text-muted-foreground italic">
              No revisions recorded.
            </p>
          )}

          <ol className="divide-y divide-border">
            {revisions?.map((revision) => (
              <li key={revision.revision} className="px-3 py-2">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    Version {revision.revision}
                  </span>
                  <RelativeTime
                    value={revision.createdAt}
                    className="tabular text-2xs text-muted-foreground"
                  />
                </div>
                <p className="mt-0.5 text-2xs text-muted-foreground">
                  {revision.editSummary || 'No summary given'}
                </p>
                <p className="text-2xs text-muted-foreground">{revision.editedByName}</p>
              </li>
            ))}
          </ol>
        </CardShell>
      )}

      <div className="rounded-card border border-border bg-surface px-3 py-2.5">
        <h2 className="micro-label mb-1.5">Handling</h2>
        <p className="text-2xs leading-relaxed text-muted-foreground">
          Classification is a handling label, not an access control. Revealing a classified article,
          and every search run against this knowledge base, is recorded in the audit log.
        </p>
      </div>
    </>
  );
}
