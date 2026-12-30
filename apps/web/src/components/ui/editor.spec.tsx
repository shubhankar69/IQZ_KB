import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CodeEditor } from './code-editor';
import { MarkdownEditor } from './markdown-editor';

function textareaOf(container: HTMLElement): HTMLTextAreaElement {
  const el = container.querySelector('textarea');
  if (!el) throw new Error('No textarea rendered');
  return el;
}

describe('CodeEditor', () => {
  it('numbers the lines in the gutter', () => {
    const { container } = render(<CodeEditor value={'a\nb\nc'} onChange={() => undefined} />);
    const gutter = container.querySelector('[aria-hidden="true"]');
    expect(gutter?.children.length).toBe(3);
    expect(gutter?.textContent).toBe('123');
  });

  it('inserts an indent on Tab instead of leaving the field', () => {
    const onChange = vi.fn();
    const { container } = render(<CodeEditor value="ab" onChange={onChange} />);

    const textarea = textareaOf(container);
    textarea.focus();
    textarea.setSelectionRange(2, 2);
    fireEvent.keyDown(textarea, { key: 'Tab' });

    expect(onChange).toHaveBeenCalledWith('ab  ');
  });

  it('replaces the selection with an indent', () => {
    const onChange = vi.fn();
    const { container } = render(<CodeEditor value="abcd" onChange={onChange} />);

    const textarea = textareaOf(container);
    textarea.focus();
    textarea.setSelectionRange(1, 3);
    fireEvent.keyDown(textarea, { key: 'Tab' });

    expect(onChange).toHaveBeenCalledWith('a  d');
  });

  it('reports the cursor position', () => {
    const { container } = render(<CodeEditor value={'one\ntwo\nthree'} onChange={() => undefined} />);
    const textarea = textareaOf(container);

    textarea.focus();
    textarea.setSelectionRange(5, 5);
    fireEvent.select(textarea);

    expect(screen.getByText('Ln 2, Col 2')).toBeTruthy();
  });

  it('drops the gutter when the text soft-wraps', () => {
    const { container } = render(
      <CodeEditor value={'a\nb'} onChange={() => undefined} softWrap />,
    );
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
  });
});

describe('MarkdownEditor', () => {
  it('wraps the selection with the bold markers', () => {
    const onChange = vi.fn();
    const { container } = render(<MarkdownEditor value="hello world" onChange={onChange} />);

    const textarea = textareaOf(container);
    textarea.focus();
    textarea.setSelectionRange(0, 5);
    fireEvent.click(screen.getByLabelText('Bold'));

    expect(onChange).toHaveBeenCalledWith('**hello** world');
  });

  it('inserts a placeholder when nothing is selected', () => {
    const onChange = vi.fn();
    const { container } = render(<MarkdownEditor value="" onChange={onChange} />);

    const textarea = textareaOf(container);
    textarea.focus();
    textarea.setSelectionRange(0, 0);
    fireEvent.click(screen.getByLabelText('Inline code'));

    expect(onChange).toHaveBeenCalledWith('`code`');
  });

  it('renders the markdown in the preview tab', () => {
    const { container } = render(
      <MarkdownEditor value={'# Heading\n\nSome **bold** text.'} onChange={() => undefined} />,
    );

    fireEvent.click(screen.getByText('Preview'));

    expect(container.querySelector('.markdown')).toBeTruthy();
    expect(container.querySelector('h1')?.textContent).toBe('Heading');
    expect(container.querySelector('strong')?.textContent).toBe('bold');
  });
});
