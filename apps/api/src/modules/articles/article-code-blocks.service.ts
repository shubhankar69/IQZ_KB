import { Injectable } from '@nestjs/common';
import type { CodeBlock } from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { parseCodeBlocks } from '../code-blocks/code-block.parser';
import { ArticleCodeBlockRepository } from './article-code-block.repository';

/**
 * The structured code blocks of an article.
 *
 * The blocks are parsed out of the markdown on save and stored as rows, so
 * they can be searched, hashed and copied individually. Reading an article
 * reads the rows rather than parsing the markdown again. The markdown is
 * a rendering concern, and the rows are the source of truth.
 *
 * This is its own service because the blocks are a sub-resource with a
 * lifecycle of their own: they are replaced wholesale on every edit, and
 * they are read independently of the article row.
 */
@Injectable()
export class ArticleCodeBlocksService {
  constructor(private readonly blocks: ArticleCodeBlockRepository) {}

  async list(user: AuthenticatedUser, articleId: string): Promise<CodeBlock[]> {
    const rows = await this.blocks.list(user, articleId);

    return rows.map((row) => ({
      id: row.id,
      position: row.position,
      language: row.language,
      content: row.content,
    }));
  }

  /**
   * Replace an article's blocks with the ones in the given markdown.
   */
  async replace(
    user: AuthenticatedUser,
    articleId: string,
    markdown: string,
  ): Promise<void> {
    const blocks = parseCodeBlocks(markdown);

    await this.blocks.replace(
      user,
      articleId,
      blocks.map((block) => ({
        position: block.position,
        language: block.language,
        content: block.content,
        contentHash: block.contentHash,
      })),
    );
  }
}
