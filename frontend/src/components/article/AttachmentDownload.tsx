import { useState } from 'react';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import { Button } from '../ui/button';

/**
 * The download button for an attachment.
 *
 * The file is fetched through a signed URL issued per request, so the
 * bytes never pass through the API.
 */
export function AttachmentDownload({ attachmentId }: { attachmentId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const result = await api.downloadUrl(attachmentId);
            window.open(result.url, '_blank', 'noopener');
          } catch (cause) {
            /**
             * A refused download says so.
             *
             * The failure used to escape as an unhandled rejection: the
             * button went back to its idle state and nothing was said,
             * so a download that the API refused looked like one that
             * was never asked for.
             */
            setError(errorMessage(cause));
          } finally {
            setBusy(false);
          }
        }}
      >
        Download
      </Button>

      {error && <p className="mt-1 text-2xs text-destructive">{error}</p>}
    </>
  );
}
