import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2 } from 'lucide-react';
import type { Article } from '@iqz-kb/shared';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { formatDate } from '../../lib/format';
import { invalidate } from '../../lib/query';
import { queryKeys } from '../../lib/query-keys';
import { Button } from '../ui/button';
import { CardShell } from '../ui/section';
import { ConfirmPanel } from '../ConfirmPanel';

/**
 * The share links of a secret article.
 *
 * A link opens the article to any signed-in colleague who holds it,
 * whatever their access to its client. The panel is shown to the people
 * who may make one, which is the author of the article and the curators;
 * the API checks the same rule again on every call.
 *
 * The token of a link is shown once, when the link is created, because
 * the server keeps only its hash. A link that has been lost is replaced
 * and the old one revoked, which is why the list has a Revoke next to
 * every link rather than a way to copy it again.
 */
export function ShareLinkPanel({ article, clientName }: { article: Article; clientName?: string }) {
  const queryClient = useQueryClient();

  /** The link that was just created, with the URL it stands for. */
  const [created, setCreated] = useState<{ id: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);

  const links = useQuery({
    queryKey: queryKeys.shareLinks(article.id),
    queryFn: () => api.shareLinks(article.id),
  });

  const refresh = () => invalidate(queryClient, [queryKeys.shareLinks(article.id)]);

  const create = useMutation({
    mutationFn: () => api.createShareLink(article.id),
    onSuccess: async (link) => {
      const url = `${window.location.origin}/articles/${article.slug}?share=${link.token}`;

      setCreated({ id: link.id, url });
      setConfirming(null);
      refresh();

      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setCopyFailed(false);
      } catch {
        // The address is on the screen either way, so a clipboard the
        // browser will not lend is a note rather than a failure.
        setCopied(false);
        setCopyFailed(true);
      }
    },
  });

  const revoke = useMutation({
    mutationFn: (linkId: string) => api.revokeShareLink(article.id, linkId),
    onSuccess: (_result, linkId) => {
      if (created?.id === linkId) setCreated(null);
      setConfirming(null);
      refresh();
    },
  });

  return (
    <CardShell title="Share link">
      <div className="space-y-2.5 px-3 py-2.5">
        <p className="text-2xs leading-relaxed text-muted-foreground">
          A link opens this article to any signed-in colleague who has it, whatever their access
          to its client. The body stays hidden until they reveal it, and the reveal is recorded.
        </p>

        {/*
          What the link is for, and what it is not.

          A link only matters for a reader who could not open the article
          anyway. A colleague who already holds a grant on this article's
          client can open it with or without the link, and revoking the
          link does not take that away from them. Saying so here is what
          stops a revocation from looking like it failed when it did not.
        */}
        {clientName && (
          <p className="text-2xs leading-relaxed text-muted-foreground">
            A colleague who already has access to {clientName} does not need this link: they can
            open the article either way, and revoking it does not change that.
          </p>
        )}

        <Button
          variant="outline"
          size="sm"
          className="w-full"
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          <Link2 className="h-3.5 w-3.5" />
          {create.isPending ? 'Creating…' : 'Create share link'}
        </Button>

        {create.isError && (
          <p role="alert" className="text-2xs text-destructive">
            {errorMessage(create.error)}
          </p>
        )}

        {created && (
          <div className="space-y-1">
            <p className="text-2xs font-medium text-foreground">
              {copied ? 'Copied. This is the only time it is shown:' : 'Created. This is the only time it is shown:'}
            </p>
            <input
              readOnly
              aria-label="Share link"
              value={created.url}
              onFocus={(event) => event.currentTarget.select()}
              className="w-full rounded-control border border-border bg-background px-2 py-1 font-mono text-2xs text-foreground"
            />
            {copyFailed && (
              <p role="alert" className="text-2xs text-destructive">
                Could not reach the clipboard. Copy the address above by hand.
              </p>
            )}
          </div>
        )}

        {links.data && links.data.length > 0 && (
          <ul className="divide-y divide-border border-t border-border">
            {links.data.map((link) =>
              confirming === link.id ? (
                <li key={link.id} className="py-2">
                  <ConfirmPanel
                    description="The link stops working: the next request that carries it is refused. A reader who already has access to this client's articles keeps it either way, and anything they have already read cannot be taken back. The link cannot be brought back."
                    confirmLabel="Revoke"
                    pendingLabel="Revoking…"
                    pending={revoke.isPending}
                    onCancel={() => setConfirming(null)}
                    onConfirm={() => revoke.mutate(link.id)}
                  />
                </li>
              ) : (
                <li key={link.id} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="text-2xs text-muted-foreground">
                    Created {formatDate(link.createdAt)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-2xs font-normal text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setConfirming(link.id)}
                  >
                    Revoke
                  </Button>
                </li>
              ),
            )}
          </ul>
        )}

        {revoke.isError && (
          <p role="alert" className="text-2xs text-destructive">
            {errorMessage(revoke.error)}
          </p>
        )}
      </div>
    </CardShell>
  );
}
