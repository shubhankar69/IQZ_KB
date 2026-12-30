import { useRef, useState } from 'react';
import {
  Bold,
  Code,
  Eye,
  Heading,
  Italic,
  Link,
  List,
  ListOrdered,
  Pencil,
  Quote,
  SquareCode,
} from 'lucide-react';
import { Markdown } from '../Markdown';
import { CodeEditor, type CodeEditorHandle } from './code-editor';
import { cn } from '../../lib/cn';

interface MarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  placeholder?: string;
  rows?: number;
}

/**
 * The markdown toolbar.
 *
 * Every action operates on the current selection, so it behaves like the
 * formatting toolbar of any markdown editor: select a word, press bold,
 * and the word is wrapped.
 */
const ACTIONS: Array<{
  icon: typeof Bold;
  label: string;
  run: (editor: CodeEditorHandle) => void;
}> = [
  { icon: Bold, label: 'Bold', run: (e) => e.wrapSelection('**', '**', 'bold text') },
  { icon: Italic, label: 'Italic', run: (e) => e.wrapSelection('_', '_', 'italic text') },
  { icon: Code, label: 'Inline code', run: (e) => e.wrapSelection('`', '`', 'code') },
  { icon: SquareCode, label: 'Code block', run: (e) => e.wrapSelection('\n```\n', '\n```\n', 'code') },
  { icon: Heading, label: 'Heading', run: (e) => e.wrapSelection('\n## ', '', 'Heading') },
  { icon: List, label: 'Bullet list', run: (e) => e.wrapSelection('\n- ', '', 'List item') },
  { icon: ListOrdered, label: 'Numbered list', run: (e) => e.wrapSelection('\n1. ', '', 'List item') },
  { icon: Link, label: 'Link', run: (e) => e.wrapSelection('[', '](https://)', 'link text') },
  { icon: Quote, label: 'Quote', run: (e) => e.wrapSelection('\n> ', '', 'Quoted text') },
];

/**
 * A markdown field with a formatting toolbar and a live preview.
 *
 * The fix is stored as markdown and rendered back to the reader, so the
 * author needs to see what they are actually writing: a raw textarea
 * hides a mistyped fence or an unbalanced bold marker until the article
 * is saved.
 */
export function MarkdownEditor({
  value,
  onChange,
  id,
  placeholder,
  rows = 12,
}: MarkdownEditorProps) {
  const editorRef = useRef<CodeEditorHandle>(null);
  const [tab, setTab] = useState<'write' | 'preview'>('write');

  const toggle = (
    <div className="flex items-center gap-0.5 rounded-[3px] border border-border bg-card p-0.5">
      <button
        type="button"
        onClick={() => setTab('write')}
        aria-pressed={tab === 'write'}
        className={cn(
          'inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-2xs font-medium transition-colors duration-100',
          tab === 'write'
            ? 'bg-muted text-foreground'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <Pencil className="h-3 w-3" />
        Write
      </button>
      <button
        type="button"
        onClick={() => setTab('preview')}
        aria-pressed={tab === 'preview'}
        className={cn(
          'inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-2xs font-medium transition-colors duration-100',
          tab === 'preview'
            ? 'bg-muted text-foreground'
            : 'text-muted-foreground hover:text-foreground',
        )}
      >
        <Eye className="h-3 w-3" />
        Preview
      </button>
    </div>
  );

  const formatButtons = ACTIONS.map((action) => (
    <button
      key={action.label}
      type="button"
      title={action.label}
      aria-label={action.label}
      onClick={() => {
        action.run(editorRef.current!);
        editorRef.current?.focus();
      }}
      className="inline-flex h-6 w-6 items-center justify-center rounded-[3px] text-muted-foreground transition-colors duration-100 hover:bg-muted hover:text-foreground"
    >
      <action.icon className="h-3.5 w-3.5" />
    </button>
  ));

  if (tab === 'preview') {
    return (
      <div className="overflow-hidden rounded-card border border-input bg-card">
        <div className="flex items-center gap-1 border-b border-border bg-surface px-1.5 py-1">
          <span className="pl-1 text-2xs text-muted-foreground">Preview</span>
          <div className="ml-auto">{toggle}</div>
        </div>
        <div className="min-h-48 px-3 py-2.5">
          {value.trim() ? (
            <Markdown content={value} />
          ) : (
            <p className="text-xs text-muted-foreground italic">Nothing to preview yet.</p>
          )}
        </div>
      </div>
    );
  }

  return (
    <CodeEditor
      ref={editorRef}
      id={id}
      value={value}
      onChange={onChange}
      rows={rows}
      softWrap
      toolbar={formatButtons}
      meta={toggle}
      placeholder={placeholder}
    />
  );
}
