import { describe, expect, it } from 'vitest';
import { fixAsMarkdown } from './fix-markdown';

describe('the fix as it goes on the clipboard', () => {
  it('is the title, the whole fix, and a way back to the article', () => {
    const markdown = fixAsMarkdown({
      title: 'Connection pool exhausted under load',
      solutionMd: 'Raise the pool size:\n\n```yaml\nmaximum-pool-size: 50\n```',
      url: 'https://kb.test/articles/pool-exhausted',
    });

    expect(markdown).toBe(
      [
        '## Connection pool exhausted under load',
        '',
        'Raise the pool size:',
        '',
        '```yaml',
        'maximum-pool-size: 50',
        '```',
        '',
        'Source: https://kb.test/articles/pool-exhausted',
      ].join('\n'),
    );
  });

  it('does not leave a blank line where the fix ends', () => {
    const markdown = fixAsMarkdown({
      title: 'A fix',
      solutionMd: 'Do the thing.\n\n',
      url: 'https://kb.test/articles/a-fix',
    });

    expect(markdown).not.toContain('Do the thing.\n\n\n');
  });
});
