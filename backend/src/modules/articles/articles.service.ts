import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  canDeEscalateClassification,
  defaultClassification,
  masksBody,
  parseVersionScope,
  relatedLimit,
  roleAtLeast,
  type Article,
  type ArticleRevision,
  type ArticleStatus,
  type ArticleSummary,
  type AuditAction,
  type CreatedShareLink,
  type RelatedArticle,
  type ShareLink,
} from '../../shared';
import { PinoLogger } from 'nestjs-pino';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { RefusalException } from '../../common/refusal';
import { assertPatchNotEmpty } from '../../common/patch';
import { describeError } from '../../common/logging/sanitize';
import { hashShareToken, newShareToken, currentShareTokenHash } from '../../common/share-token';
import type { ArticleSelect } from '../../db/types';
import { AuditService } from '../../db/audit.service';
import { computeFingerprint } from '../../common/error-fingerprint';
import { codeTextFrom } from '../code-blocks/code-block.parser';
import { AttachmentsService } from '../attachments/attachments.service';
import { ClientsService } from '../clients/clients.service';
import { ProjectsService } from '../clients/projects.service';
import { TagsService } from '../tags/tags.service';
import { TagAssignmentService } from '../tags/tag-assignment.service';
import { ArticleCodeBlocksService } from './article-code-blocks.service';
import { ArticleRepository } from './article.repository';
import { ArticleShareLinkRepository } from './article-share-link.repository';
import { ArticleViewRepository } from './article-view.repository';
import type { ArticleListFilters } from './article.types';
import type { ArticleBodyDto, ArticlePatchInput } from './articles.dto';
import { ArticleRevisionsService } from './article-revisions.service';
import { ArticleSlugService } from './article-slug.service';
import { ArticleVerificationCountsService } from './article-verification-counts.service';
import {
  isDeEscalation,
  resolveClassification,
  scanArticleBody,
} from './article-secret-scan';
import { toArticle, toArticleSummary, toRelatedArticle } from './article.mapper';
import { relatedVerdict } from './article-related';
import { NO_VERIFICATIONS } from './article.types';

/**
 * The articles.
 *
 * This service is the orchestrator: it decides what an article read
 * involves, who may perform each write, and in what order the parts are
 * assembled. The parts themselves live in services that each own one
 * concern: the repository owns the rows, the code-block service owns the
 * blocks, the revision service owns the history, the slug service owns the
 * address, and the count service owns the success rate.
 *
 * Nothing here touches a table directly. That is what keeps the class
 * about articles rather than about SQL.
 */

/**
 * How an article that is not a draft gets back into circulation.
 *
 * Saying which is friendlier than saying nothing: an article that was
 * taken out of circulation comes back through its own action, not through
 * publishing it again.
 */
const WAY_BACK: Partial<Record<ArticleStatus, string>> = {
  outdated: ' An outdated article comes back by being marked current.',
  archived: ' An archived article comes back by being restored.',
};
@Injectable()
export class ArticlesService {
  constructor(
    private readonly articles: ArticleRepository,
    private readonly views: ArticleViewRepository,
    private readonly tags: TagsService,
    private readonly tagAssignments: TagAssignmentService,
    private readonly attachments: AttachmentsService,
    private readonly codeBlocks: ArticleCodeBlocksService,
    private readonly revisionHistory: ArticleRevisionsService,
    private readonly counts: ArticleVerificationCountsService,
    private readonly slugs: ArticleSlugService,
    private readonly clients: ClientsService,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService,
    private readonly logger: PinoLogger,
    private readonly shareLinks: ArticleShareLinkRepository,
  ) {}

  // ---------------------------------------------------------------------
  // Reads
  // ---------------------------------------------------------------------

  /**
   * Fetch one article by id or slug.
   *
   * A `secret` article is returned masked unless the caller explicitly
   * reveals it, in which case the reveal is written to the audit log.
   */
  async get(
    user: AuthenticatedUser,
    idOrSlug: string,
    reveal = false,
  ): Promise<Article> {
    const row = await this.requireArticle(user, idOrSlug);
    return this.read(user, row, reveal);
  }

  /**
   * Assemble the article and everything hanging off it.
   *
   * The parts are fetched in parallel because they are independent, and
   * each is fetched in one query for the whole article rather than one
   * query per part.
   */
  private async read(
    user: AuthenticatedUser,
    row: ArticleSelect,
    reveal: boolean,
  ): Promise<Article> {
    /**
     * A reveal of masked content is recorded.
     *
     * The audit entry is the point of the reveal: the classification does
     * not stop anybody reading, so the record of who read what is what
     * makes it a handling rule rather than a formality.
     *
     * A reveal through a share link says which link it came through. The
     * reader of a shared article is often somebody the policies would not
     * otherwise have admitted, so the link is the reason the reveal was
     * possible at all, and the entry without it would not say why this
     * person could read this article.
     */
    if (masksBody(row.classification) && reveal) {
      const shareLinkId = await this.shareLinks.idForCurrentToken(user);

      await this.audit.recordSafely(user.id, 'article.reveal', 'article', row.id, {
        classification: row.classification,
        ...(shareLinkId ? { via: 'share_link', shareLinkId } : {}),
      });
    }

    const [codeBlocks, attachments, tagList, authors, counts] = await Promise.all([
      this.codeBlocks.list(user, row.id),
      this.attachments.listForArticle(user, row.id),
      this.tags.forArticle(row.id),
      this.articles.findAuthorNames(user, [row.created_by]),
      this.counts.forArticle(user, row.id),
    ]);

    return toArticle(row, {
      tags: tagList,
      counts,
      codeBlocks,
      attachments,
      authorName: authors.get(row.created_by),
      reveal,
    });
  }

  /**
   * Record that a reader opened an article.
   *
   * A view is somebody arriving, not somebody asking for the data. The
   * article is fetched again whenever something about it changes (a
   * verification, a comment, the window regaining focus), and counting
   * those fetches made the counter a count of refetches rather than of
   * readers.
   *
   * The article is checked first, so a view can only be recorded for an
   * article the reader may open: an article they cannot see is a 404, and
   * not a count.
   *
   * The counting itself happens after the answer has been given. A reader
   * came to read an article, not to wait for a counter, and the number on
   * the page is the number that was there when they arrived, so the count
   * that lands a moment later is invisible to them, and the number does
   * not move under their hand.
   */
  async recordView(user: AuthenticatedUser, id: string): Promise<void> {
    const article = await this.articles.findVisible(user, id);
    if (!article) throw new NotFoundException('Article not found');

    /**
     * A draft does not collect views.
     *
     * A view is a reader arriving, and a reader does not arrive at a
     * draft: a draft is not in the search index and cannot be found, so
     * the only people who open one are the author and the people
     * curating it. Those openings are not readers, and counting them
     * would hand the article a popularity it had not earned, which is
     * then carried over to the published article.
     */
    if (article.status === 'draft') return;

    /**
     * The count is written in the background.
     *
     * The failure is caught and logged rather than left to escape: an
     * unhandled rejection takes the process down, and a counter that
     * silently stops counting is worse than one that was never right.
     */
    void this.views.record(user, article.id).catch((error: unknown) => {
      /**
       * The failure is written down as a record rather than as a
       * sentence.
       *
       * The error is reduced first: a database error carries the
       * statement that failed, and a stack says where the application
       * is installed. Neither belongs in a log.
       */
      this.logger.error({
        event: 'article.view_not_recorded',
        outcome: 'error',
        article_id: article.id,
        actor_id: user.id,
        ...describeError(error),
      });
    });
  }

  async list(
    user: AuthenticatedUser,
    filters: ArticleListFilters,
  ): Promise<ArticleSummary[]> {
    const rows = await this.articles.list(user, filters);

    /**
     * The tags and the verification counts for the whole page are fetched
     * in two queries rather than two per article. The per-article version
     * opened a transaction each: six articles meant six concurrent
     * transactions, which is most of the connection pool.
     */
    const ids = rows.map((row) => row.id);

    const [tagsByArticle, countsByArticle, authorNames] = await Promise.all([
      this.tags.forArticles(ids),
      this.counts.forArticles(user, ids),
      /*
        Who wrote each one, resolved for the whole page in one query.

        A list of other people's work needs to say whose work it is: a
        draft with no author is a draft nobody can chase up. The names
        come from the display-name helper rather than from a join on
        `users`, because the helper exposes the display name and nothing
        else, and a join is one `select` away from the email address.
      */
      this.articles.findAuthorNames(user, rows.map((row) => row.created_by)),
    ]);

    return rows.map((row) =>
      toArticleSummary(
        row,
        tagsByArticle.get(row.id) ?? [],
        countsByArticle.get(row.id) ?? { ...NO_VERIFICATIONS },
        { id: row.created_by, name: authorNames.get(row.created_by) },
      ),
    );
  }

  /**
   * The articles related to this one.
   *
   * The list under an article: the other articles about the same
   * failure. It is the compounding the knowledge base is for. The same
   * error turns up in one project and then in another, and the second
   * reader should find the first answer without having to search for
   * it again.
   *
   * The articles are found by the same signals the search uses, so an
   * article that a search would have found is an article that is listed
   * here. They are not filtered by client: the reader is shown what
   * they may see, which is decided by the read rules, and not only
   * what their own project wrote.
   */
  async related(
    user: AuthenticatedUser,
    idOrSlug: string,
    limit?: number,
  ): Promise<RelatedArticle[]> {
    const source = await this.requireArticle(user, idOrSlug);

    /**
     * A share link opens one article, and nothing else.
     *
     * The list under an article is a way into more of the knowledge
     * base than the link carries, so a reader who came by one is not
     * given it. Nothing is lost to them: every article on the list is
     * one they may open themselves if their own access allows it, and
     * the link is not what gives them access to those. What the link
     * opens is this article, and the list is a way into others.
     */
    if (currentShareTokenHash()) return [];

    const rows = await this.articles.findRelated(user, source, relatedLimit(limit));

    /**
     * The tags for the whole list, in one query.
     */
    const tagsByArticle = await this.tags.forArticles(rows.map((row) => row.id));

    const related: RelatedArticle[] = [];

    for (const row of rows) {
      /**
       * The verdict is made here, from the signals, rather than in the
       * query. The query finds the candidates; what a candidate means is
       * one rule, and it is the same rule wherever it is applied.
       */
      const verdict = relatedVerdict({
        fingerprintMatch: row.fingerprint_match,
        fragmentSimilarity: row.fragment_similarity,
        titleSimilarity: row.title_similarity,
      });

      if (!verdict) continue;

      related.push(toRelatedArticle(row, tagsByArticle.get(row.id) ?? [], verdict));
    }

    return related;
  }

  // ---------------------------------------------------------------------
  // Writes
  // ---------------------------------------------------------------------

  async create(user: AuthenticatedUser, input: ArticleBodyDto): Promise<Article> {
    await this.validateAttribution(user, input.clientId, input.projectId);

    const solutionMd = input.solutionMd ?? '';
    const errorSignature = input.errorSignature ?? '';
    const fingerprint = errorSignature ? computeFingerprint(errorSignature) : null;

    /**
     * The classification, and what the scanner made of the body.
     *
     * §7 says the scanner flags credentials in the body and the code
     * blocks, and that a finding escalates the article to `secret`, the
     * same rule the attachments follow. The code blocks are not scanned
     * separately: they are extracted out of the fix, so scanning the fix
     * scans them.
     *
     * The escalation is not a punishment: it is the handling the content
     * needs. An article holding a credential does not belong in a search
     * result, and it is not the author's fault that a stack trace
     * happened to include one.
     */
    const findings = scanArticleBody({
      symptom: input.symptom,
      errorSignature,
      rootCause: input.rootCause,
      solutionMd,
    });

    const chosen =
      input.classification ?? defaultClassification(Boolean(input.clientId));

    const classification = resolveClassification(chosen, findings);

    const row = await this.articles.insert(user, {
      slug: await this.slugs.generate(input.title),
      title: input.title,
      symptom: input.symptom ?? '',
      error_signature: errorSignature,
      error_fingerprint: fingerprint,
      root_cause: input.rootCause ?? '',
      solution_md: solutionMd,
      code_text: codeTextFrom(solutionMd),
      classification,
      client_id: input.clientId ?? null,
      project_id: input.projectId ?? null,
      version_scope: parseVersionScope(input.versionScope),
      status: 'draft',
      duplicate_of_id: input.duplicateOfId ?? null,
      created_by: user.id,
    });

    await this.codeBlocks.replace(user, row.id, solutionMd);

    if (input.tags?.length) {
      await this.tagAssignments.setForArticle(user, row.id, input.tags);
    }

    await this.revisionHistory.snapshot(user, row.id, 'Created');
    await this.audit.recordSafely(user.id, 'article.create', 'article', row.id, {
      title: row.title,
    });

    if (findings.length > 0) {
      await this.audit.recordSafely(user.id, 'article.escalate', 'article', row.id, {
        classification,
        from: chosen,
        findings: findings.map((finding) => finding.pattern),
      });
    }

    return this.get(user, row.id);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    input: ArticlePatchInput,
  ): Promise<Article> {
    const existing = await this.requireArticle(user, id);

    if (existing.created_by !== user.id && !roleAtLeast(user.role, 'editor')) {
      throw new RefusalException(
        'not_the_author_or_editor',
        'Only the author or an editor can change this article.',
      );
    }

    /**
     * The fields the caller actually mentioned.
     *
     * A field that was not mentioned keeps its value, so a patch that
     * mentions nothing changes nothing. Writing the row as it already
     * was says the caller changed something when they did not, and it
     * records a revision snapshot and an audit entry for a change that
     * never happened.
     *
     * The rule is the one the other two patch services follow, and it
     * lives in one place so that the three cannot drift apart.
     */
    const mentioned = Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== undefined),
    );

    assertPatchNotEmpty(mentioned);

    const clientId = input.clientId !== undefined ? input.clientId : existing.client_id;
    const projectId = input.projectId !== undefined ? input.projectId : existing.project_id;

    await this.validateAttribution(user, clientId, projectId);

    const solutionMd = input.solutionMd ?? existing.solution_md;
    const errorSignature = input.errorSignature ?? existing.error_signature;

    /**
     * The classification, and what the scanner made of the body.
     *
     * The same rule as on create: a credential in the body means the
     * article is handled as `secret`. And the same rule in the other
     * direction: an author may escalate an article freely, but lowering
     * one is a curator's decision, because the article may have been
     * marked secret for a reason somebody else knows.
     */
    const chosen = input.classification ?? existing.classification;

    const findings = scanArticleBody({
      symptom: input.symptom ?? existing.symptom,
      errorSignature,
      rootCause: input.rootCause ?? existing.root_cause,
      solutionMd,
    });

    if (
      findings.length === 0 &&
      isDeEscalation(existing.classification, chosen) &&
      !canDeEscalateClassification(user.role)
    ) {
      throw new RefusalException(
        'only_an_editor_may_de_escalate',
        'Only an editor or an administrator can lower the classification of an article. ' +
          'Ask a curator to do it, or leave the article as it is.',
      );
    }

    const classification = resolveClassification(chosen, findings);

    /**
     * A field that can be *cleared* has to say so.
     *
     * `clientId` and `projectId` use `!== undefined`, so `null` clears them
     * and an absent field leaves them alone. `versionScope` used `??`,
     * which treats `null` and "not mentioned" the same, so an author who
     * emptied the field in the editor could not remove it, and the old
     * value stayed in the database.
     *
     * The value is normalised on the way in, so the list is stored in one
     * shape however it was typed: comma separated, with the parts
     * trimmed and the empty ones dropped.
     */
    const versionScope = parseVersionScope(
      input.versionScope !== undefined ? input.versionScope : existing.version_scope,
    );

    /**
     * The writes use the resolved id, not the one that arrived in the URL.
     *
     * The route accepts a slug as well as a uuid, and `requireArticle`
     * above has already turned either of them into the row. Writing with
     * the raw parameter sent the slug to a `uuid` column, which Postgres
     * refused with `22P02`, and the refusal was a 500 rather than the
     * 200 the caller was promised.
     */
    await this.articles.update(user, existing.id, {
      title: input.title ?? existing.title,
      symptom: input.symptom ?? existing.symptom,
      error_signature: errorSignature,
      error_fingerprint: errorSignature ? computeFingerprint(errorSignature) : null,
      root_cause: input.rootCause ?? existing.root_cause,
      solution_md: solutionMd,
      code_text: codeTextFrom(solutionMd),
      classification,
      client_id: clientId ?? null,
      project_id: projectId ?? null,
      version_scope: versionScope,
      /**
       * The duplicate link, written on the same terms as the other
       * clearable fields. It was accepted by the DTO and honoured on
       * create, but dropped here, so a `PATCH` that set it returned 200
       * and changed nothing.
       */
      duplicate_of_id:
        input.duplicateOfId !== undefined ? input.duplicateOfId : existing.duplicate_of_id,
      updated_at: new Date(),
    });

    await this.codeBlocks.replace(user, existing.id, solutionMd);

    if (input.tags) {
      await this.tagAssignments.setForArticle(user, existing.id, input.tags);
    }

    await this.revisionHistory.snapshot(user, existing.id, input.editSummary ?? 'Edited');
    await this.audit.recordSafely(user.id, 'article.update', 'article', existing.id, {
      fields: Object.keys(input),
    });

    if (findings.length > 0) {
      await this.audit.recordSafely(user.id, 'article.escalate', 'article', existing.id, {
        classification,
        from: chosen,
        findings: findings.map((finding) => finding.pattern),
      });
    }

    return this.get(user, existing.id);
  }

  /**
   * The revision history of an article.
   */
  async revisions(user: AuthenticatedUser, idOrSlug: string): Promise<ArticleRevision[]> {
    const row = await this.requireArticle(user, idOrSlug);
    return this.revisionHistory.list(user, row.id);
  }

  // ---------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------

  /**
   * Publish. Direct publish by design: there is no review queue, so the
   * `pending_review` state was removed from the workflow.
   *
   * Two rules, and the API is where they are enforced rather than left to
   * the button being hidden.
   *
   * Only the author of the article or a curator may publish it. The same
   * rule the edit check uses, and the same one the editor follows when it
   * offers the button.
   *
   * Only a draft may be published. Publishing is what puts an article into
   * circulation, so an article that is already in it is not published
   * again: that would rewrite who published it and when, for no reason.
   * And an article that was taken out of circulation is not published
   * either, because bringing it back is a curator's decision and has its
   * own action: an outdated article comes back by being marked current,
   * an archived one by being restored.
   */
  async publish(user: AuthenticatedUser, idOrSlug: string): Promise<Article> {
    const row = await this.requireArticle(user, idOrSlug);

    if (row.created_by !== user.id && !roleAtLeast(user.role, 'editor')) {
      throw new RefusalException(
        'not_the_author_or_editor',
        'Only the author or an editor can publish this article.',
      );
    }

    if (row.status !== 'draft') {
      throw new BadRequestException(
        `The article is ${row.status}. Only a draft can be published.` +
          (WAY_BACK[row.status] ?? ''),
      );
    }

    await this.articles.setStatus(user, row.id, 'published', {
      at: new Date(),
      by: user.id,
    });

    await this.audit.recordSafely(user.id, 'article.publish', 'article', row.id, {
      previousStatus: row.status,
    });

    return this.get(user, row.id);
  }

  async markOutdated(user: AuthenticatedUser, idOrSlug: string): Promise<Article> {
    return this.transition(user, idOrSlug, 'outdated', 'article.mark_outdated');
  }

  /**
   * Mark an outdated article current again.
   *
   * The other half of marking an article outdated. A curator who marked
   * one by mistake, or marked it before the fix was checked again, can
   * put it back, and an article that cannot be brought back is a decision
   * that cannot be taken back.
   *
   * Only a curator can, because only a curator could take it out in the
   * first place. The API enforces that, so the rule does not rest on
   * the button being hidden.
   *
   * The article is published as of now, the way publishing an article
   * is: it is in circulation from this moment.
   */
  async markCurrent(user: AuthenticatedUser, idOrSlug: string): Promise<Article> {
    const row = await this.requireArticle(user, idOrSlug);

    if (row.status !== 'outdated') {
      throw new BadRequestException(
        `The article is ${row.status}. Only an outdated article can be marked current.`,
      );
    }

    await this.articles.setStatus(user, row.id, 'published', {
      at: new Date(),
      by: user.id,
    });

    await this.audit.recordSafely(user.id, 'article.mark_current', 'article', row.id, {
      previousStatus: row.status,
    });

    return this.get(user, row.id);
  }

  async archive(user: AuthenticatedUser, idOrSlug: string): Promise<Article> {
    return this.transition(user, idOrSlug, 'archived', 'article.archive');
  }

  /**
   * Put an archived article back in circulation.
   *
   * The other half of archiving. An article is archived because it is
   * out of date, duplicated, or not the one to publish, and every one of
   * those reasons can change: the fix is checked again, the duplicate is
   * merged, the article turns out to be worth keeping. An action that
   * cannot be taken back is a decision that cannot be taken back.
   *
   * Only a curator can, because only a curator could archive it in the
   * first place.
   *
   * The article comes back as published, which is what the action means:
   * it is in circulation again. The status it had before it was archived
   * is not kept.
   */
  async restore(user: AuthenticatedUser, idOrSlug: string): Promise<Article> {
    const row = await this.requireArticle(user, idOrSlug);

    if (row.status !== 'archived') {
      throw new BadRequestException(
        `The article is ${row.status}. Only an archived article can be restored.`,
      );
    }

    await this.articles.setStatus(user, row.id, 'published', {
      at: new Date(),
      by: user.id,
    });

    await this.audit.recordSafely(user.id, 'article.restore', 'article', row.id, {
      previousStatus: row.status,
    });

    return this.get(user, row.id);
  }

  // ---------------------------------------------------------------------
  // Share links
  // ---------------------------------------------------------------------

  /**
   * Create a link that lets whoever holds it open this article.
   *
   * The token is returned here and nowhere else: the database holds its
   * SHA-256, so a link that has been lost is replaced rather than
   * recovered.
   */
  async createShareLink(user: AuthenticatedUser, idOrSlug: string): Promise<CreatedShareLink> {
    const row = await this.requireSharable(user, idOrSlug);

    const token = newShareToken();
    const link = await this.shareLinks.create(user, {
      articleId: row.id,
      tokenHash: hashShareToken(token),
    });

    await this.audit.recordSafely(user.id, 'article.share_link_created', 'article', row.id, {
      shareLinkId: link.id,
    });

    return {
      id: link.id,
      articleId: row.id,
      createdAt: link.created_at.toISOString(),
      token,
    };
  }

  /** The links of an article that still work. */
  async listShareLinks(user: AuthenticatedUser, idOrSlug: string): Promise<ShareLink[]> {
    const row = await this.requireSharable(user, idOrSlug);
    const links = await this.shareLinks.listForArticle(user, row.id);

    return links.map((link) => ({
      id: link.id,
      articleId: row.id,
      createdAt: link.created_at.toISOString(),
    }));
  }

  /**
   * Revoke a link.
   *
   * The reader who holds it stops being able to open the article at once:
   * the next request with that token is a 404. A link that is already
   * revoked is a 404 too, so revoking one twice says nothing was done
   * rather than pretending it was done again.
   */
  async revokeShareLink(user: AuthenticatedUser, idOrSlug: string, linkId: string): Promise<void> {
    const row = await this.requireSharable(user, idOrSlug);

    const revoked = await this.shareLinks.revoke(user, row.id, linkId);
    if (!revoked) throw new NotFoundException('Share link not found');

    await this.audit.recordSafely(user.id, 'article.share_link_revoked', 'article', row.id, {
      shareLinkId: linkId,
    });
  }

  /**
   * The article a link may be made for, and the caller who may make one.
   *
   * The same rule as every other write on an article: its author, or a
   * curator. And the article has to be one a link makes sense for: a
   * `secret` article that is in the knowledge base. A draft is not in
   * it, and an archived article has been taken out of it on purpose, so
   * a link to either would be a way round a decision somebody made.
   */
  private async requireSharable(
    user: AuthenticatedUser,
    idOrSlug: string,
  ): Promise<ArticleSelect> {
    const row = await this.requireArticle(user, idOrSlug);

    if (row.created_by !== user.id && !roleAtLeast(user.role, 'editor')) {
      throw new RefusalException(
        'not_the_author_or_editor',
        'Only the author or an editor can share this article.',
      );
    }

    if (row.classification !== 'secret') {
      throw new BadRequestException(
        'Only an article classified as secret can be shared by link. An article with another ' +
          'classification is read by the people who have access to its client, so it needs no link.',
      );
    }

    if (row.status !== 'published' && row.status !== 'outdated') {
      throw new BadRequestException(
        `The article is ${row.status}. Only a published or outdated article can be shared by link.` +
          (WAY_BACK[row.status] ?? ''),
      );
    }

    return row;
  }

  /**
   * Move an article to a lifecycle state that records no publisher.
   *
   * Publishing and the two demotions differ only in what they record, so
   * they share one path: the difference is data, not behaviour.
   */
  private async transition(
    user: AuthenticatedUser,
    idOrSlug: string,
    status: ArticleStatus,
    action: AuditAction,
  ): Promise<Article> {
    const row = await this.requireArticle(user, idOrSlug);

    await this.articles.setStatus(user, row.id, status);

    await this.audit.recordSafely(user.id, action, 'article', row.id, {
      previousStatus: row.status,
    });

    return this.get(user, row.id);
  }

  /**
   * Delete an article.
   *
   * The article is not removed: it is stamped with who deleted it and
   * when, and every read filters it out, so it disappears from search
   * and from every list, and the removal is on the record rather than
   * only the absence of the row.
   *
   * The permission is kept deliberately narrow: the author of the
   * article, or an editor or admin. Anyone else who wants an article out
   * of circulation should archive it instead.
   *
   * The dependent rows (comments, verifications, revisions, tags,
   * bookmarks) go with it, and are stamped as well. The stored files do
   * not: they live in the object bucket, so they are removed explicitly
   * first.
   */
  async remove(user: AuthenticatedUser, idOrSlug: string): Promise<void> {
    const row = await this.requireArticle(user, idOrSlug);

    const isAuthor = row.created_by === user.id;
    const isCurator = roleAtLeast(user.role, 'editor');

    if (!isAuthor && !isCurator) {
      throw new RefusalException(
        'not_the_author_or_editor',
        'Only the author or an editor can delete this article. Archive it instead to take it out of circulation.',
      );
    }

    const removed = await this.attachments.removeAllForArticle(user, row.id);

    await this.articles.remove(user, row.id);

    await this.audit.recordSafely(user.id, 'article.delete', 'article', row.id, {
      title: row.title,
      slug: row.slug,
      status: row.status,
      attachments: removed,
    });
  }

  /**
   * Find articles that may be duplicates of the one being written.
   *
   * Two signals: fuzzy title similarity, and an exact error fingerprint
   * match. The fingerprint match is the stronger signal: it means the
   * same error, verbatim.
   */
  async duplicateCheck(
    user: AuthenticatedUser,
    title: string,
    errorSignature: string,
  ): Promise<ArticleSummary[]> {
    const fingerprint = errorSignature ? computeFingerprint(errorSignature) : null;

    const rows = await this.articles.findPossibleDuplicates(user, title, fingerprint);

    const [tagsByArticle, countsByArticle] = await Promise.all([
      this.tags.forArticles(rows.map((row) => row.id)),
      this.counts.forArticles(user, rows.map((row) => row.id)),
    ]);

    return rows.map((row) =>
      toArticleSummary(
        row,
        tagsByArticle.get(row.id) ?? [],
        countsByArticle.get(row.id) ?? { ...NO_VERIFICATIONS },
      ),
    );
  }

  // ---------------------------------------------------------------------
  // Internals
  // ---------------------------------------------------------------------

  /**
   * Validate the attribution.
   *
   * A client and a project say where an issue came from, and there are
   * three rules about them.
   *
   * The first is coherence: a project belongs to a client, so naming a
   * project without the client that owns it is meaningless, and naming a
   * project of one client with another is a statement that is not true.
   *
   * The second is that the caller may read the client. An article filed
   * under a client is part of that client's knowledge base, so filing one
   * under a client the caller has not been granted is writing into
   * somebody else's knowledge base. The client is looked up through the
   * read rules rather than compared against a list, so a client the
   * caller cannot see is not found and the answer says nothing about
   * whether it exists.
   *
   * The third is that an article may belong to no client at all. That is
   * cross-client knowledge, and everybody may write it.
   */
  private async validateAttribution(
    user: AuthenticatedUser,
    clientId: string | null | undefined,
    projectId: string | null | undefined,
  ): Promise<void> {
    if (projectId && !clientId) {
      throw new BadRequestException(
        'An article with a project must also name the client that owns it.',
      );
    }

    if (!clientId) return;

    await this.clients.requireClient(user, clientId);

    if (!projectId) return;

    const project = await this.projects.get(user, projectId);

    if (project.clientId !== clientId) {
      throw new BadRequestException(
        'The project does not belong to the client the article names.',
      );
    }
  }

  private async requireArticle(
    user: AuthenticatedUser,
    idOrSlug: string,
  ): Promise<ArticleSelect> {
    const row = await this.articles.findByReference(user, idOrSlug);
    if (!row) throw new NotFoundException('Article not found');
    return row;
  }
}
