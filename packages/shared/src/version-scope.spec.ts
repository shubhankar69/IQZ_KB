import { describe, expect, it } from 'vitest';
import { formatVersionScope, parseVersionScope } from './version-scope';

/**
 * The version scope.
 *
 * It is a list, and it has two forms: the one it is stored in and the
 * one it is read in. The stored form is comma separated, because that is
 * what a person types into a text field. The read form uses a middle
 * dot, because the scope sits in a line of metadata set small and a row
 * of commas is hard to read there.
 *
 * The two are separated because they used not to be: the display form was
 * what got stored, and the editor showed a person a value they could not
 * add to.
 */

describe('the version scope', () => {
  it('stores a list comma separated', () => {
    expect(parseVersionScope('Spring Boot 3.2.x, Postgres 15')).toBe(
      'Spring Boot 3.2.x, Postgres 15',
    );
  });

  it('accepts the dot it used to be written with', () => {
    // The data written before the convention changed used the dot, and a
    // person who copies one out of a rendered page brings it with them.
    expect(parseVersionScope('Spring Boot 3.2.x · Postgres 15')).toBe(
      'Spring Boot 3.2.x, Postgres 15',
    );
  });

  it('trims the parts and drops the empty ones', () => {
    expect(parseVersionScope('  Spring Boot 3.2.x ,,  Postgres 15 , ')).toBe(
      'Spring Boot 3.2.x, Postgres 15',
    );
  });

  it('has nothing for an empty value', () => {
    expect(parseVersionScope('')).toBeNull();
    expect(parseVersionScope('   ')).toBeNull();
    expect(parseVersionScope(null)).toBeNull();
    expect(parseVersionScope(undefined)).toBeNull();
  });

  it('reads a list with a dot between the parts', () => {
    expect(formatVersionScope('Spring Boot 3.2.x, Postgres 15')).toBe(
      'Spring Boot 3.2.x · Postgres 15',
    );
  });

  it('reads one part as itself', () => {
    expect(formatVersionScope('Postgres 15')).toBe('Postgres 15');
  });

  it('reads nothing as nothing', () => {
    expect(formatVersionScope(null)).toBe('');
    expect(formatVersionScope('')).toBe('');
  });

  it('survives a round trip', () => {
    const stored = 'Spring Boot 3.2.x, Hibernate 6.4, Postgres 15';

    expect(parseVersionScope(formatVersionScope(stored))).toBe(stored);
  });
});
