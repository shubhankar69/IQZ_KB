import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ARTICLE_MAX_TAGS } from '@iqz-kb/shared';
import { ArticleBodyDto, ArticlePatchDto } from './articles.dto';

/**
 * The article DTOs.
 *
 * The distinction the DTO has to get right is between "the field was not
 * mentioned" and "the field was mentioned and is null". The first leaves
 * the article alone; the second clears it. A field whose type says
 * `?: string | null` accepts the second, and a field whose type says
 * `?: string` does not.
 *
 * The version scope is the one that had it backwards: its type said null
 * clears it, its own docblock said so, and the validator rejected it, so
 * emptying the field in the editor was a 400.
 */

async function errorsFor(dto: new () => object, payload: Record<string, unknown>) {
  const errors = await validate(plainToInstance(dto, payload));
  return errors.map((error) => error.property);
}

describe('the article body', () => {
  it('accepts a null version scope, which clears it', async () => {
    expect(await errorsFor(ArticleBodyDto, { title: 'A', versionScope: null })).toEqual([]);
  });

  it('accepts a comma separated version scope', async () => {
    expect(
      await errorsFor(ArticleBodyDto, { title: 'A', versionScope: 'Spring Boot 3.2.x, Postgres 15' }),
    ).toEqual([]);
  });

  it('accepts no version scope at all', async () => {
    expect(await errorsFor(ArticleBodyDto, { title: 'A' })).toEqual([]);
  });

  it('still refuses a null where null means nothing', async () => {
    // `symptom` is not nullable: there is no way to say "clear the
    // symptom", so a null there is a caller who got the field wrong.
    expect(await errorsFor(ArticleBodyDto, { title: 'A', symptom: null })).toContain('symptom');
  });

  it('still refuses a null where null means nothing, on an edit', async () => {
    expect(await errorsFor(ArticlePatchDto, { symptom: null })).toContain('symptom');
  });

  it('accepts a null version scope on an edit', async () => {
    expect(await errorsFor(ArticlePatchDto, { versionScope: null })).toEqual([]);
  });
});

describe('the tags on an article', () => {
  const tags = (count: number) =>
    Array.from({ length: count }, (_, i) => ({ slug: `tag-${i}` }));

  it('accepts a list within the limit', async () => {
    expect(
      await errorsFor(ArticleBodyDto, { title: 'A', tags: tags(ARTICLE_MAX_TAGS) }),
    ).toEqual([]);
  });

  it('refuses a list past the limit', async () => {
    expect(
      await errorsFor(ArticleBodyDto, { title: 'A', tags: tags(ARTICLE_MAX_TAGS + 1) }),
    ).toContain('tags');
  });

  it('refuses a list past the limit on an edit too', async () => {
    expect(
      await errorsFor(ArticlePatchDto, { tags: tags(ARTICLE_MAX_TAGS + 1) }),
    ).toContain('tags');
  });
});
