import { describe, expect, it } from 'vitest';
import { isSlug, slugify, SLUG_MAX_LENGTH } from './text';

/**
 * The shape of a slug.
 *
 * A slug is made by `slugify` and it is what a filter URL names a tag
 * by, so the shape it has and the shape that is checked have to be the
 * same one. The check is what refuses a caller that sends something
 * else, and the two drifting apart would make it refuse tags the system
 * made.
 */

describe('the slug a piece of text turns into', () => {
  it('is lowercase, with the words joined by single dashes', () => {
    expect(slugify('Spring Boot')).toBe('spring-boot');
    expect(slugify('Spring   Boot!!')).toBe('spring-boot');
  });

  it('has no dash at either end', () => {
    expect(slugify('  --Spring Boot--  ')).toBe('spring-boot');
  });

  it('does not end in a dash when the cut lands on one', () => {
    // The cut comes before the ends are trimmed, so a slug that is cut
    // short is trimmed afterwards and does not keep the dash.
    const slug = slugify(`${'a'.repeat(SLUG_MAX_LENGTH - 1)} b`);

    expect(slug.length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    expect(slug.endsWith('-')).toBe(false);
  });
});

describe('whether a string is a slug', () => {
  it('accepts a slug', () => {
    expect(isSlug('spring-boot')).toBe(true);
    expect(isSlug('postgresql')).toBe(true);
    expect(isSlug('error-404')).toBe(true);
  });

  it('refuses anything that is not one', () => {
    expect(isSlug('')).toBe(false);
    expect(isSlug('Spring Boot')).toBe(false);
    expect(isSlug('spring_boot')).toBe(false);
    expect(isSlug('spring--boot')).toBe(false);
    expect(isSlug('-spring')).toBe(false);
    expect(isSlug('spring-')).toBe(false);
  });

  it('refuses one that is longer than a slug may be', () => {
    expect(isSlug('a'.repeat(SLUG_MAX_LENGTH))).toBe(true);
    expect(isSlug('a'.repeat(SLUG_MAX_LENGTH + 1))).toBe(false);
  });

  it('accepts what `slugify` makes', () => {
    /**
     * The two have to agree, because the check is what refuses a caller
     * that sends something else, and a check that refused a tag the
     * system made would refuse the tag rather than the caller.
     */
    const texts = [
      'Spring Boot',
      'PostgreSQL 16',
      'Error 404',
      'a b c d e',
      'snake_case_name',
      'MixedCASE',
      'trailing punctuation!!',
      '  spaced  out  ',
      'unicode ünïcödé',
      'symbols !@#$%^&*()',
      '---',
      'a'.repeat(200),
      `${'a'.repeat(59)} b`,
      'digits 123 and 456',
    ];

    for (const text of texts) {
      const slug = slugify(text);

      // A text with nothing in it to make a slug from makes no slug,
      // and an empty string is not one.
      if (slug) {
        expect(isSlug(slug)).toBe(true);
      }
    }
  });

  it('makes no slug out of a text with nothing in it', () => {
    expect(slugify('!!!')).toBe('');
    expect(isSlug(slugify('!!!'))).toBe(false);
  });

  it('never makes a slug longer than the limit', () => {
    for (const text of ['a'.repeat(200), `${'a'.repeat(59)} b`, 'Spring Boot']) {
      expect(slugify(text).length).toBeLessThanOrEqual(SLUG_MAX_LENGTH);
    }
  });
});
