import { Lock } from 'lucide-react';
import { Button } from './ui/button';

/**
 * The banner for content classified as `secret`.
 *
 * A `secret` article comes back with its body blanked out until the
 * reader asks for it, and the ask is recorded in the audit log. The
 * banner says so, because a reader who is refused without explanation
 * cannot tell a bug from a policy.
 *
 * It appears on the article page and in the editor, so it is one
 * component with a configurable button label.
 */
export function RestrictedNotice({
  actionLabel,
  onReveal,
}: {
  actionLabel: string;
  onReveal: () => void;
}) {
  return (
    <div className="mb-6 rounded-card border border-destructive/40 bg-destructive/5 px-4 py-3.5">
      <h3 className="mb-1 flex items-center gap-2 text-xs font-semibold text-destructive">
        <Lock className="h-3.5 w-3.5" />
        This article contains restricted content
      </h3>
      <p className="mb-3 text-xs text-muted-foreground">
        It is classified as <strong>secret</strong>. Its body is blanked out until it is revealed,
        and the reveal is recorded in the audit log.
      </p>
      <Button variant="destructive" size="sm" onClick={onReveal}>
        {actionLabel}
      </Button>
    </div>
  );
}
