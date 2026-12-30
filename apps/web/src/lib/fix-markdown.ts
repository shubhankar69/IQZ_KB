/**
 * The fix, as it goes on the clipboard.
 *
 * A developer who found a fix here is usually about to paste it
 * somewhere else: a ticket, a chat, a commit message. What they want is
 * the whole fix as one piece of Markdown, with the title on it and a way
 * back to the article, rather than the code blocks one at a time.
 */
export function fixAsMarkdown({
  title,
  solutionMd,
  url,
}: {
  title: string;
  solutionMd: string;
  /** Where the article lives, so the reader of the ticket can go to it. */
  url: string;
}): string {
  return [`## ${title}`, '', solutionMd.trim(), '', `Source: ${url}`].join('\n');
}
