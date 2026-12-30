import { createHash } from 'node:crypto';

/**
 * Structured code blocks.
 *
 * Markdown fences are parsed on save into rows, which gives us per-block copy
 * buttons, language detection, and a separate searchable `code_text`
 * column, so a search for `NullPointerException` finds the article even
 * though the term only appears inside a code block.
 */

interface ParsedCodeBlock {
  position: number;
  language: string;
  content: string;
  contentHash: string;
}

/** Fenced code blocks. The info string on the opening fence is the language. */
const FENCE_PATTERN = /```([^\n`]*)\n([\s\S]*?)```/g;

const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'jsx',
  ts: 'typescript',
  tsx: 'tsx',
  py: 'python',
  rb: 'ruby',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  console: 'bash',
  yml: 'yaml',
  'docker-compose': 'yaml',
  properties: 'properties',
  'c#': 'csharp',
  cs: 'csharp',
  golang: 'go',
  kt: 'kotlin',
  postgres: 'sql',
  psql: 'sql',
  mysql: 'sql',
  text: 'text',
  txt: 'text',
  '': 'text',
};

export function normaliseLanguage(info: string): string {
  const raw = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
  return LANGUAGE_ALIASES[raw] ?? raw;
}

function hashContent(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

/**
 * Extract every fenced code block from a markdown document, in order.
 */
export function parseCodeBlocks(markdown: string): ParsedCodeBlock[] {
  const blocks: ParsedCodeBlock[] = [];
  const pattern = new RegExp(FENCE_PATTERN.source, 'g');

  let match: RegExpExecArray | null;
  while ((match = pattern.exec(markdown)) !== null) {
    const info = match[1] ?? '';
    const content = (match[2] ?? '').replace(/\n$/, '');

    blocks.push({
      position: blocks.length,
      language: normaliseLanguage(info),
      content,
      contentHash: hashContent(content),
    });
  }

  return blocks;
}

/**
 * The concatenated body of every code block, used to populate the
 * `code_text` column for searching.
 */
export function codeTextFrom(markdown: string): string {
  return parseCodeBlocks(markdown)
    .map((b) => b.content)
    .join('\n');
}
