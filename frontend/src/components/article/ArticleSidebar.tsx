import { useState } from 'react';
import { formatVersionScope, type Article, type ArticleRevision } from '../../shared';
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
  projectsPending,
  revisions,
}: {
  article: Article;
  clientName?: string;
  projectName?: string;
  projectsPending?: boolean;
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

  /**
   * What the classification means, and what is on the record.
   *
   * The two are not the same for every classification. A
   * `client_confidential` article is a handling label: its excerpt is
   * redacted in the lists, and the article is readable in full by
   * anybody who may see it. A `secret` one is an access control as
   * well, and saying otherwise would tell a reader that a secret is
   * only a label when the article is in fact closed to them: the body
   * is withheld until it is revealed, and the article turns up in the
   * search results and the lists for a curator and its author only.
   */
  const handling =
    article.classification === 'secret'
      ? 'Secret classification is an access control as well as a handling label. ' +
        'The body is withheld until the reader reveals it, and the article turns up ' +
        'in the search results and the lists for a curator and its author only. ' +
        'The reveal, and every search run against this knowledge base, is recorded ' +
        'in the audit log.'
      : 'Classification is a handling label, not an access control: the article is ' +
        'readable by anybody who may see it. Every search run against this knowledge ' +
        'base is recorded in the audit log.';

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
          {/*
            The client and the project are named only to a reader who
            may see them.

            The catalogue is scoped to the caller's grants, so a reader
            who has none for this client gets no name to show. The id
            is not a fallback worth printing: it says nothing a reader
            can act on, and it puts a row of a client they are not
            cleared for on the page. The name comes and goes with the
            grants, and a reader with them sees it.
          */}
          <Detail label="Client">
            {article.clientId ? (clientName ?? 'Restricted') : 'Cross-client'}
          </Detail>
          <Detail label="Project">
            {article.projectId
              ? (projectName ?? (projectsPending ? '…' : 'Restricted'))
              : 'None'}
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
        <p className="text-2xs leading-relaxed text-muted-foreground">{handling}</p>
      </div>
    </>
  );
}
