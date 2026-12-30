import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { Tag } from '@iqz-kb/shared';
import { TagEditor } from './TagEditor';

const TAXONOMY: Tag[] = [
  {
    id: 't1',
    slug: 'hikaricp',
    displayName: 'HikariCP',
    kind: 'technology',
    isCanonical: true,
    usageCount: 12,
  },
  {
    id: 't2',
    slug: 'postgresql',
    displayName: 'PostgreSQL',
    kind: 'technology',
    isCanonical: true,
    usageCount: 8,
  },
  {
    id: 't3',
    slug: 'conn-timeout',
    displayName: 'Connection timeout',
    kind: 'error_code',
    isCanonical: true,
    usageCount: 3,
  },
  {
    id: 't4',
    slug: 'networking',
    displayName: 'Networking',
    kind: 'category',
    isCanonical: true,
    usageCount: 5,
  },
];

function setup(overrides: Partial<React.ComponentProps<typeof TagEditor>> = {}) {
  const onAdd = vi.fn();
  const onRemove = vi.fn();
  const onClearAll = vi.fn();
  const onAcceptDetected = vi.fn();

  const view = render(
    <TagEditor
      selected={[]}
      onAdd={onAdd}
      onRemove={onRemove}
      onClearAll={onClearAll}
      onAcceptDetected={onAcceptDetected}
      suggestions={TAXONOMY}
      {...overrides}
    />,
  );

  return { ...view, onAdd, onRemove, onClearAll, onAcceptDetected };
}

describe('TagEditor', () => {
  it('offers the existing taxonomy when the field is focused', () => {
    setup();

    fireEvent.focus(screen.getByLabelText('Add a tag'));

    expect(screen.getByText('HikariCP')).toBeTruthy();
    expect(screen.getByText('PostgreSQL')).toBeTruthy();
    expect(screen.getByText('Connection timeout')).toBeTruthy();
  });

  it('offers the most used tags first', () => {
    setup();

    fireEvent.focus(screen.getByLabelText('Add a tag'));

    // HikariCP (12), PostgreSQL (8), Networking (5), Connection timeout (3).
    const offered = screen.getAllByRole('option').map((option) => option.textContent);
    expect(offered.map((text) => text?.replace(/\s+/g, ' ').trim())).toEqual([
      expect.stringContaining('HikariCP'),
      expect.stringContaining('PostgreSQL'),
      expect.stringContaining('Networking'),
      expect.stringContaining('Connection timeout'),
    ]);
  });

  it('filters the taxonomy as you type', () => {
    setup();

    const input = screen.getByLabelText('Add a tag');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'post' } });

    expect(screen.getByText('PostgreSQL')).toBeTruthy();
    expect(screen.queryByText('HikariCP')).toBeNull();
  });

  it('adds the tag with its kind and usage count', () => {
    const { onAdd } = setup();

    fireEvent.focus(screen.getByLabelText('Add a tag'));
    fireEvent.click(screen.getByText('HikariCP'));

    expect(onAdd).toHaveBeenCalledWith('hikaricp', 'HikariCP', 'technology');
  });

  it('offers to create a tag that is not in the taxonomy', () => {
    const { onAdd } = setup();

    const input = screen.getByLabelText('Add a tag');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'MyOwnTag' } });

    expect(screen.getByText('Create "MyOwnTag"')).toBeTruthy();

    fireEvent.click(screen.getByText('Create "MyOwnTag"'));
    expect(onAdd).toHaveBeenCalledWith('myowntag', 'MyOwnTag', 'freeform');
  });

  it('does not offer to create a tag that already exists', () => {
    setup();

    const input = screen.getByLabelText('Add a tag');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'HikariCP' } });

    expect(screen.queryByText('Create "HikariCP"')).toBeNull();
  });

  /**
   * The slug is computed the way the server computes it.
   *
   * It used to be lowercased here and nothing more, so the two sides
   * disagreed about every name with a space, a slash, a dot or an
   * underscore in it. The client offered to create a tag that already
   * existed, and the server then refused with "a tag called
   * 'connection-timeout' already exists".
   */
  it('matches a tag whose name needs slugging', () => {
    setup();

    const input = screen.getByLabelText('Add a tag');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'Connection Timeout' } });

    expect(screen.queryByText('Create "Connection Timeout"')).toBeNull();
  });

  it('creates a new tag with the slug the server would compute', () => {
    const { onAdd } = setup();

    const input = screen.getByLabelText('Add a tag');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'My Own Tag' } });

    fireEvent.click(screen.getByText('Create "My Own Tag"'));

    expect(onAdd).toHaveBeenCalledWith('my-own-tag', 'My Own Tag', 'freeform');
  });

  it('removes a selected tag', () => {
    const { onRemove } = setup({
      selected: [{ slug: 'hikaricp', displayName: 'HikariCP', kind: 'technology' }],
    });

    fireEvent.click(screen.getByLabelText('Remove HikariCP'));

    expect(onRemove).toHaveBeenCalledWith('hikaricp');
  });

  it('hides an already selected tag from the suggestions', () => {
    setup({
      selected: [{ slug: 'hikaricp', displayName: 'HikariCP', kind: 'technology' }],
    });

    fireEvent.focus(screen.getByLabelText('Add a tag'));

    // The chosen tag still shows as a chip; it is only the suggestions
    // list that must not offer it again.
    const listbox = screen.getByRole('listbox');
    expect(within(listbox).queryByText('HikariCP')).toBeNull();
    expect(within(listbox).getByText('PostgreSQL')).toBeTruthy();
  });

  it('accepts a detected suggestion', () => {
    const { onAcceptDetected } = setup({
      detected: [
        {
          slug: 'conn-timeout',
          displayName: 'Connection timeout',
          kind: 'error_code',
          confidence: 0.9,
          source: 'auto_extracted',
        },
      ],
    });

    fireEvent.click(screen.getByText('Connection timeout'));

    expect(onAcceptDetected).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'conn-timeout', kind: 'error_code' }),
    );
  });

  it('clears every selected tag at once', () => {
    const { onClearAll } = setup({
      selected: [
        { slug: 'hikaricp', displayName: 'HikariCP', kind: 'technology' },
        { slug: 'postgresql', displayName: 'PostgreSQL', kind: 'technology' },
      ],
    });

    expect(screen.getByText('2 tags selected')).toBeTruthy();
    fireEvent.click(screen.getByText('Clear all'));

    expect(onClearAll).toHaveBeenCalled();
  });

  it('offers no clear-all when nothing is selected', () => {
    setup();

    expect(screen.queryByText('Clear all')).toBeNull();
  });

  it('legends only the kinds in play', () => {
    setup({
      selected: [{ slug: 'hikaricp', displayName: 'HikariCP', kind: 'technology' }],
    });

    // Technology is on the selected tag, so it is in the legend.
    expect(screen.getByText('Technology')).toBeTruthy();
    // Error code is not, so listing it would be noise.
    expect(screen.queryByText('Error code')).toBeNull();
  });

  it('legends the taxonomy when nothing is selected yet', () => {
    setup();

    expect(screen.getByText('Technology')).toBeTruthy();
    expect(screen.getByText('Category')).toBeTruthy();
    expect(screen.getByText('Error code')).toBeTruthy();
  });
});

/**
 * Where the list opens.
 *
 * jsdom has no layout, so the geometry the editor reads is stubbed: the
 * page scrolls in `<main>`, and the form's action bar is sticky at the
 * bottom of it.
 */
describe('TagEditor placement', () => {
  function box(top: number, bottom: number): DOMRect {
    return {
      top,
      bottom,
      left: 0,
      right: 400,
      width: 400,
      height: bottom - top,
      x: 0,
      y: top,
      toJSON: () => ({}),
    } as DOMRect;
  }

  function setupInForm(field: [number, number], actions: [number, number]) {
    render(
      <main>
        <form>
          <TagEditor
            selected={[]}
            onAdd={vi.fn()}
            onRemove={vi.fn()}
            onClearAll={vi.fn()}
            suggestions={TAXONOMY}
          />
          <div data-editor-actions />
        </form>
      </main>,
    );

    const input = screen.getByLabelText('Add a tag');
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(box(...field));
    vi.spyOn(
      document.querySelector('[data-editor-actions]') as HTMLElement,
      'getBoundingClientRect',
    ).mockReturnValue(box(...actions));
    vi.spyOn(document.querySelector('main') as HTMLElement, 'getBoundingClientRect').mockReturnValue(
      box(56, actions[1]),
    );

    fireEvent.focus(input);
    return screen.getByRole('listbox');
  }

  it('opens downward when the whole list fits above the action bar', () => {
    const list = setupInForm([100, 130], [700, 760]);

    expect(list.className).toContain('top-full');
    expect(list.style.maxHeight).toBe('256px');
  });

  it('opens upward rather than under the action bar', () => {
    // 52px between the field and the bar: the list would hide Save and
    // Publish, so it goes the other way.
    const list = setupInForm([600, 630], [690, 750]);

    expect(list.className).toContain('bottom-full');
    expect(list.style.maxHeight).toBe('256px');
  });

  it('caps the list to the room there is', () => {
    // 150px above the field, and less than that below it.
    const list = setupInForm([206, 236], [300, 360]);

    expect(list.className).toContain('bottom-full');
    expect(list.style.maxHeight).toBe('142px');
  });
});
