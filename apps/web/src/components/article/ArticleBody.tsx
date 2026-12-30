import type { Article } from '@iqz-kb/shared';
import { Markdown } from '../Markdown';
import { Badge } from '../ui/badge';
import { Section } from '../ui/section';
import { formatBytes } from '../../lib/format';
import { AttachmentDownload } from './AttachmentDownload';
import { CopyFixButton } from './CopyFixButton';

/**
 * The article's body: the symptom, the cause, the fix, and the files.
 *
 * The order is the whole point of the format (symptom → cause → fix),
 * because that is the order a developer arrives in and the order they
 * need it in.
 */
export function ArticleBody({ article }: { article: Article }) {
  return (
    <>
      <Section title="Symptom">
        {article.symptom ? (
          <p className="prose text-[0.8125rem] leading-relaxed whitespace-pre-wrap text-foreground">
            {article.symptom}
          </p>
        ) : article.contentRestricted ? (
          <p className="text-xs text-muted-foreground italic">
            Withheld. The article is classified as secret.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground italic">No symptom recorded.</p>
        )}
        {article.errorSignature && (
          <details className="mt-3 rounded-card border border-border bg-card px-3 py-2">
            <summary className="cursor-pointer text-2xs text-muted-foreground">
              Error signature
            </summary>
            <pre className="signature mt-2 overflow-x-auto font-mono text-2xs leading-relaxed">
              <code>{article.errorSignature}</code>
            </pre>
          </details>
        )}
      </Section>

      {article.rootCause && (
        <Section title="Root cause">
          <p className="prose text-[0.8125rem] leading-relaxed whitespace-pre-wrap text-foreground">
            {article.rootCause}
          </p>
        </Section>
      )}

      <Section
        title="Fix"
        action={
          article.solutionMd ? (
            <CopyFixButton article={article} solutionMd={article.solutionMd} />
          ) : undefined
        }
      >
        {article.solutionMd ? (
          <Markdown content={article.solutionMd} />
        ) : (
          <p className="text-xs text-muted-foreground italic">No fix recorded.</p>
        )}
      </Section>

      {article.attachments.length > 0 && (
        <Section title="Attachments">
          <ul className="divide-y divide-border rounded-card border border-border bg-card">
            {article.attachments.map((attachment) => (
              <li key={attachment.id} className="flex items-center gap-3 px-3 py-2">
                <span className="min-w-0 flex-1 truncate font-mono text-2xs text-foreground">
                  {attachment.filename}
                </span>
                <span className="tabular shrink-0 text-2xs text-muted-foreground">
                  {formatBytes(attachment.sizeBytes)}
                </span>
                {attachment.scanStatus === 'flagged' && (
                  <Badge variant="destructive" title="This file matched a secret pattern">
                    possible secret
                  </Badge>
                )}
                <AttachmentDownload attachmentId={attachment.id} />
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
