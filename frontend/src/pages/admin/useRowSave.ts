import { useState } from 'react';
import { errorMessage } from '../../lib/errors';

/**
 * The outcome of a form in a row's panel.
 *
 * The panel closes the moment the answer is known, so a refusal has to be
 * shown inside it. A refusal shown at the top of the page is a refusal
 * the person editing did not see: their window is on the row they were
 * editing, the row still shows the old name, and nothing moves.
 *
 * The three admin rows (tag, client, project) all have the same shape, so
 * the rule is written down once.
 */
export function useRowSave() {
  const [error, setError] = useState<string | null>(null);

  /**
   * Run a change, and close the panel only if it worked.
   */
  async function save(run: () => Promise<unknown>, close: () => void): Promise<void> {
    setError(null);

    try {
      await run();
      close();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return { error, save };
}
