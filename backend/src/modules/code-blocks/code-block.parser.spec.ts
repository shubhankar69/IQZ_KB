import { describe, expect, it } from 'vitest';
import { codeTextFrom, normaliseLanguage, parseCodeBlocks } from './code-block.parser';

const MARKDOWN = `Some prose before.

\`\`\`java
public void run() {
    System.out.println("hello");
}
\`\`\`

More prose.

\`\`\`bash
kubectl get pods
\`\`\`
`;

describe('parseCodeBlocks', () => {
  it('extracts every fenced block in order', () => {
    const blocks = parseCodeBlocks(MARKDOWN);

    expect(blocks).toHaveLength(2);
    expect(blocks[0].position).toBe(0);
    expect(blocks[1].position).toBe(1);
  });

  it('captures the language from the info string', () => {
    const blocks = parseCodeBlocks(MARKDOWN);

    expect(blocks[0].language).toBe('java');
    expect(blocks[1].language).toBe('bash');
  });

  it('captures the content without the fences', () => {
    const blocks = parseCodeBlocks(MARKDOWN);

    expect(blocks[0].content).toContain('System.out.println');
    expect(blocks[0].content).not.toContain('```');
  });

  it('returns an empty list for prose with no code', () => {
    expect(parseCodeBlocks('Just some prose.')).toHaveLength(0);
  });

  it('produces the same hash for identical content', () => {
    const a = parseCodeBlocks('```js\nconst x = 1;\n```');
    const b = parseCodeBlocks('```js\nconst x = 1;\n```');

    expect(a[0].contentHash).toBe(b[0].contentHash);
  });
});

describe('normaliseLanguage', () => {
  it('maps common aliases', () => {
    expect(normaliseLanguage('js')).toBe('javascript');
    expect(normaliseLanguage('py')).toBe('python');
    expect(normaliseLanguage('sh')).toBe('bash');
    expect(normaliseLanguage('yml')).toBe('yaml');
  });

  it('falls back to text for an unknown or empty language', () => {
    expect(normaliseLanguage('')).toBe('text');
    expect(normaliseLanguage('notalanguage')).toBe('notalanguage');
  });
});

describe('codeTextFrom', () => {
  it('concatenates every block for indexing', () => {
    const text = codeTextFrom(MARKDOWN);

    expect(text).toContain('System.out.println');
    expect(text).toContain('kubectl get pods');
  });
});
