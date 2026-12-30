import { useEffect } from 'react';
import { api } from '../api';

/**
 * Count the article as read.
 *
 * A view is somebody opening the article, so it is said when the page
 * opens, not when the data is fetched. The article is fetched again
 * whenever something about it changes (a verification, a comment, the
 * window regaining focus), and counting those fetches made the number on
 * the sidebar a count of refetches rather than of readers.
 *
 * Neither the reader nor the page waits for it. The request is fired and
 * forgotten, the API answers "noted" and counts in the background, and
 * the number on the page is the number that was there when the reader
 * arrived, so the count that lands a moment later moves nothing under
 * their hand.
 *
 * A failure here is not worth telling the reader about. They came to read
 * an article, and the article is on their screen either way.
 */
export function useRecordView(articleId: string | undefined) {
  useEffect(() => {
    if (!articleId) return;

    void api.recordView(articleId).catch(() => {
      /* a view that cannot be counted is not the reader's problem */
    });
  }, [articleId]);
}
