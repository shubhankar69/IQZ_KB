import { Injectable } from '@nestjs/common';
import { slugify } from '@iqz-kb/shared';
import { ArticleRepository } from './article.repository';

/** How many times to try for a free slug before giving up on the suffix. */
const MAX_ATTEMPTS = 20;

/**
 * Slug generation.
 *
 * A slug is the article's public address, so it has to be stable once
 * written, which is why it is generated once, at creation, and never
 * edited afterwards. Editing it would break every link to the article.
 *
 * This is its own service because it is a distinct concern from the
 * article itself: it is the one piece of article state that is derived
 * from another, and it is the only part of creation that has to retry.
 */
@Injectable()
export class ArticleSlugService {
  constructor(private readonly articles: ArticleRepository) {}

  /**
   * A slug for a title that nothing else is using.
   *
   * The title is slugified, then a short random suffix is appended so two
   * articles about the same problem do not collide. The suffix is random
   * rather than a counter because the check and the insert are not one
   * atomic statement, and a counter would need a lock to be correct.
   */
  async generate(title: string): Promise<string> {
    const base = slugify(title) || 'article';

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const suffix = Math.random().toString(36).slice(2, 7);
      const slug = `${base}-${suffix}`;

      if (!(await this.articles.isSlugTaken(slug))) return slug;
    }

    return `${base}-${Date.now()}`;
  }
}
