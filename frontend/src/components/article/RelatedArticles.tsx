import { Link } from 'react-router-dom';
import {
  CLASSIFICATION_LABELS,
  RELATED_REASON_LABELS,
  type RelatedArticle,
} from '../../shared';
import { useSession } from '../../lib/auth';
import { clientName } from '../../lib/queries/use-taxonomy';
import { SuccessRate } from '../ArticleCard';
import { Badge } from '../ui/badge';
import { Section } from '../ui/section';

/**
 * The articles related to the one being read.
 *
 * The compounding the knowledge base is for. The same error turns up in
 * one project and then in another, and the reader who has just read the
 * fix should be shown the article that already has the answer instead of
 * having to search for it again.
 *
 * Each row says why it is there, because "related" on its own is not
 * useful: the reader needs to know whether this is the same error
 * verbatim, the same error seen from another project, or the same
 * problem in different words. And each row says whose article it is,
 * because the answer is often not in the reader's own project.
 */
export function RelatedArticles({
  articles,
}: {
  articles: RelatedArticle[] | undefined;
}) {
  const { clients } = useSession();

  /**
   * Nothing related, nothing shown.
   *
   * An empty section would be a heading with nothing under it, which
   * reads as a section that failed to load rather than as a section
   * with nothing in it.
   */
  if (!articles || articles.length === 0) return null;

  return (
    <Section title="Related articles">
      <ul className="divide-y divide-border overflow-hidden rounded-card border border-border">
        {articles.map((article) => {
          const client = clientName(clients, article.clientId);

          return (
            <li key={article.id}>
              <Link
                to={`/articles/${article.slug}`}
                state={{ status: article.status }}
                className="block px-4 py-3 transition-colors hover:bg-muted/50"
              >
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="min-w-0 truncate text-[0.8125rem] font-semibold text-foreground">
                    {article.title}
                  </span>
                  <Badge variant="neutral" className="shrink-0 normal-case">
                    {RELATED_REASON_LABELS[article.reason]}
                  </Badge>
                </div>

                {/*
                  A redacted excerpt says so, rather than showing nothing.

                  An empty line reads as an article with no symptom
                  recorded, and the reader would go looking for a bug
                  that is not there.
                */}
                {article.excerptRestricted ? (
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground italic">
                    Excerpt withheld: this article is classified as{' '}
                    {CLASSIFICATION_LABELS[article.classification].toLowerCase()}.
                  </p>
                ) : (
                  article.symptom && (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {article.symptom}
                    </p>
                  )
                )}

                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-2xs text-muted-foreground">
                  <span title="The client this article belongs to">
                    {article.clientId ? (client ?? 'Restricted') : 'Cross-client'}
                  </span>
                  <SuccessRate worked={article.workedCount} total={article.totalCount} />
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
