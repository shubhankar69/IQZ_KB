import { describe, expect, it } from 'vitest';
import { firstWords, formatDateTime, formatRelative } from './format';

/**
 * The relative dates.
 *
 * The one that matters is the last: nothing in this system can have
 * happened yet, so a date in the future is a row written with a date
 * nobody checked. It used to read "just now" (a date in the future is
 * less than a minute away as far as the arithmetic is concerned), which
 * hid the one thing the reader needed to see.
 */

const secondsAgo = (seconds: number) =>
  new Date(Date.now() - seconds * 1000).toISOString();

describe('a relative date', () => {
  it('says just now for the last minute', () => {
    expect(formatRelative(secondsAgo(10))).toBe('just now');
  });

  it('counts the minutes', () => {
    expect(formatRelative(secondsAgo(300))).toBe('5m ago');
  });

  it('counts the hours', () => {
    expect(formatRelative(secondsAgo(7200))).toBe('2h ago');
  });

  it('counts the days', () => {
    expect(formatRelative(secondsAgo(3 * 86_400))).toBe('3d ago');
  });

  it('gives the date of anything older than a month', () => {
    expect(formatRelative(secondsAgo(60 * 86_400))).toMatch(/20\d\d/);
  });

  it('gives the date of a timestamp in the future, not "just now"', () => {
    const future = new Date(Date.now() + 12 * 86_400 * 1000).toISOString();

    expect(formatRelative(future)).not.toBe('just now');
    expect(formatRelative(future)).toMatch(/20\d\d/);
  });

  it('has nothing to say about nothing', () => {
    expect(formatRelative(null)).toBe('None');
    expect(formatRelative('not a date')).toBe('None');
  });
});

describe('a date and a time', () => {
  it('gives the day and the hour', () => {
    const stamp = formatDateTime('2026-01-02T15:32:00Z');

    expect(stamp).toMatch(/2026/);
    expect(stamp).toMatch(/Jan/);
  });

  it('has nothing to say about nothing', () => {
    expect(formatDateTime(null)).toBe('None');
    expect(formatDateTime('not a date')).toBe('None');
  });
});

describe('the opening of a title', () => {
  it('keeps four words', () => {
    expect(firstWords('PDF export times out after 30 seconds for documents')).toBe(
      'PDF export times out…',
    );
  });

  it('leaves a short title whole', () => {
    expect(firstWords('Access token rejected')).toBe('Access token rejected');
  });

  it('takes the number of words it is given', () => {
    expect(firstWords('PDF export times out after 30 seconds', 2)).toBe('PDF export…');
  });

  it('says nothing about nothing', () => {
    expect(firstWords('   ')).toBe('');
  });
});
