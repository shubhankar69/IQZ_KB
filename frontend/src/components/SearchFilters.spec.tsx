import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { filterableClassifications, type DataClassification } from '../shared';
import { SearchFilters, type ActiveFilters } from './SearchFilters';

/**
 * The classification filter in the rail.
 *
 * A classification says how an article is handled rather than who may
 * read it, and the rail is the only place a reader can ask for the
 * articles of one handling.
 *
 * `secret` is a filter for a curator. A secret article is discoverable by
 * a curator and by its own author, and a curator is the one reader who
 * holds the whole knowledge base, so the secret articles are a filter for
 * them. The API refuses the value to everybody else, so the rail offers
 * exactly what the API accepts: an option that would be refused is not
 * offered.
 */

function renderRail(
  role: 'admin' | 'editor' | 'developer' | 'viewer',
  active: Partial<ActiveFilters> = {},
) {
  const onChange = vi.fn();

  render(
    <SearchFilters
      clients={[]}
      projects={[]}
      classifications={filterableClassifications(role)}
      active={{ tags: [], ...active }}
      onChange={onChange}
    />,
  );

  return { onChange };
}

describe('the classification filter', () => {
  it('offers the three classifications that describe how an article is handled', () => {
    renderRail('developer');

    expect(screen.getByLabelText('General')).toBeTruthy();
    expect(screen.getByLabelText('Internal')).toBeTruthy();
    expect(screen.getByLabelText('Confidential')).toBeTruthy();
  });

  it('does not offer the secret classification to a developer', () => {
    renderRail('developer');

    // A developer discovers the secret articles they wrote and nothing
    // else, and a filter is not a way to narrow to your own articles.
    expect(screen.queryByLabelText('Secret')).toBeNull();
  });

  it('offers the secret classification to a curator', () => {
    renderRail('editor');

    // A curator holds the whole knowledge base, so a secret article a
    // curator cannot find is one nobody has looked at.
    expect(screen.getByLabelText('Secret')).toBeTruthy();
  });

  it('offers the secret classification to an administrator', () => {
    renderRail('admin');

    expect(screen.getByLabelText('Secret')).toBeTruthy();
  });

  it('reports the classification that was chosen', () => {
    const { onChange } = renderRail('developer');

    screen.getByLabelText('Confidential').click();

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ classification: 'client_confidential' }),
    );
  });

  it('reports the secret classification for a curator', () => {
    const { onChange } = renderRail('editor');

    screen.getByLabelText('Secret').click();

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ classification: 'secret' }),
    );
  });

  it('has the chosen classification checked', () => {
    renderRail('developer', { classification: 'client_internal' });

    expect((screen.getByLabelText('Internal') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('General') as HTMLInputElement).checked).toBe(false);
  });

  it('clears the filter when all classifications are chosen', () => {
    const { onChange } = renderRail('developer', { classification: 'client_internal' });

    screen.getByLabelText('All classifications').click();

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ classification: undefined }),
    );
  });
});

/**
 * The list the rail is given is the list the API accepts.
 *
 * The two copies of the vocabulary are the same rule written twice, so a
 * reader who is offered `secret` is a reader the API will answer, and a
 * reader who is not offered it would only have been refused.
 */
describe('the classifications a reader may filter by', () => {
  const names = (role: 'admin' | 'editor' | 'developer' | 'viewer'): DataClassification[] =>
    [...filterableClassifications(role)];

  it('are the three handling classifications for a developer', () => {
    expect(names('developer')).toEqual([
      'general_knowledge',
      'client_internal',
      'client_confidential',
    ]);
  });

  it('are the three handling classifications and the secret one for a curator', () => {
    expect(names('editor')).toEqual([
      'general_knowledge',
      'client_internal',
      'client_confidential',
      'secret',
    ]);
    expect(names('admin')).toEqual(names('editor'));
  });
});
