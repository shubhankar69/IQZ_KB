import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { SingleQueryParamPipe } from './single-query-param.pipe';

/**
 * A repeated query parameter.
 *
 * Express parses `?tags=a&tags=b` into an array, and every handler here
 * declares its query parameters as strings. The array is what turns a URL
 * the caller wrote by accident into a 500, so the pipe refuses it at the
 * edge and names the parameter that was repeated.
 */

const pipe = new SingleQueryParamPipe();

/** The metadata Nest builds for `@Query('name')`. */
const named = (name: string) => ({ type: 'query' as const, metatype: String, data: name });

describe('a single query parameter', () => {
  it('passes a string through unchanged', () => {
    expect(pipe.transform('pool', named('q'))).toBe('pool');
  });

  it('passes an absent parameter through', () => {
    expect(pipe.transform(undefined, named('q'))).toBeUndefined();
  });

  it('refuses a parameter that was given twice', () => {
    expect(() => pipe.transform(['a', 'b'], named('tags'))).toThrow(BadRequestException);
  });

  it('names the parameter that was given twice', () => {
    expect(() => pipe.transform(['a', 'b'], named('tags'))).toThrow(
      '"tags" was given more than once. Send it once.',
    );
  });

  it('refuses a parameter that arrived as an object', () => {
    expect(() => pipe.transform({ a: 'b' }, named('tags'))).toThrow(BadRequestException);
  });
});

describe('the whole query string', () => {
  const whole = { type: 'query' as const, metatype: Object, data: undefined };

  it('passes through when every value is a single value', () => {
    const query = { q: 'pool', page: '2' };
    expect(pipe.transform(query, whole)).toBe(query);
  });

  it('refuses it when one value was given twice', () => {
    expect(() => pipe.transform({ q: 'pool', tags: ['a', 'b'] }, whole)).toThrow(
      '"tags" was given more than once. Send it once.',
    );
  });
});

describe('parameters that are not query parameters', () => {
  it('leaves a body alone', () => {
    const body = { tags: ['a', 'b'] };
    expect(
      pipe.transform(body, { type: 'body' as const, metatype: Object, data: undefined }),
    ).toBe(body);
  });

  it('leaves a path parameter alone', () => {
    expect(
      pipe.transform('abc', { type: 'param' as const, metatype: String, data: 'id' }),
    ).toBe('abc');
  });
});
