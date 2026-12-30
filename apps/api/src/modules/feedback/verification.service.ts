import { BadRequestException, Injectable } from '@nestjs/common';
import {
  canVerifyFix,
  masksBody,
  requiresNote,
  VERIFICATION_NOTE_REQUIRED,
  type Verification,
  type VerificationNote,
  type VerificationOutcome,
} from '@iqz-kb/shared';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { RefusalException } from '../../common/refusal';
import { redactSecretMatches } from '../../common/secret-scanner';
import { AuditService } from '../../db/audit.service';
import type { ArticleSelect } from '../../db/types';
import { ArticleResolverService } from '../articles/article-resolver.service';
import { VerificationRepository } from './verification.repository';

/**
 * Verifications.
 *
 * One verification per developer per article. This is the signal that
 * separates a proven fix from a plausible one, and it feeds the search
 * ranking: an article that twelve of fifteen developers confirmed outranks
 * a newer, plausible-looking one with no track record.
 *
 * The service owns the policy: an article is addressed by its slug, and
 * it is the service that turns that into an id. The repository owns the
 * rows.
 */
@Injectable()
export class VerificationService {
  constructor(
    private readonly articles: ArticleResolverService,
    private readonly verifications: VerificationRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * Record whether the fix worked.
   *
   * The two outcomes that say the fix did not work have to be explained.
   * "Worked" is one tap and needs no words; the other two are a claim
   * that the article is wrong, and a claim without a reason is not
   * something the author can act on, so a bare "didn't work" is refused
   * rather than stored, and the note that comes with it is shown to
   * whoever reads the article next.
   */
  async verify(
    user: AuthenticatedUser,
    idOrSlug: string,
    outcome: VerificationOutcome,
    note: string,
  ): Promise<Verification> {
    const trimmed = note.trim();

    if (requiresNote(outcome) && !trimmed) {
      throw new BadRequestException(VERIFICATION_NOTE_REQUIRED);
    }

    const article = await this.articles.resolve(user, idOrSlug);

    /**
     * The author may not judge their own fix.
     *
     * A verification is a claim from somebody who tried the fix, and the
     * author has already written it: they cannot report on it. The count
     * is what the ranking reads, and a self-verification is not evidence
     * of anything, so it would be a way of promoting an article rather
     * than a way of describing one.
     *
     * The verdict is refused rather than quietly dropped, because a
     * caller who was told nothing would believe their answer had been
     * recorded.
     */
    if (!canVerifyFix(user.role, user.id, article.created_by)) {
      throw new RefusalException(
        'not_the_article_author',
        'You cannot verify your own fix. Somebody else has to try it and say whether it worked.',
      );
    }

    /**
     * A credential is removed from the note before it is written down.
     *
     * A note that says the fix did not work is the note most likely to
     * carry a connection string or a token, because that is what the
     * reader had in front of them. The scanner's rules are conservative,
     * so a placeholder is redacted rather than refused: the note is
     * still a note, and the reader who wrote it is told that it came
     * back with the secret taken out of it.
     */
    const redacted = redactSecretMatches(trimmed);

    await this.verifications.record(user, article.id, outcome, redacted.text);

    if (redacted.removed > 0) {
      await this.audit.recordSafely(user.id, 'verification.redact', 'article', article.id, {
        removed: redacted.removed,
      });
    }

    return this.summary(user, article, false);
  }

  /**
   * How the fix is doing, what this developer said about it, and what the
   * others said about why it did not work.
   */
  async verificationSummary(
    user: AuthenticatedUser,
    idOrSlug: string,
    reveal = false,
  ): Promise<Verification> {
    const article = await this.articles.resolve(user, idOrSlug);
    return this.summary(user, article, reveal);
  }

  /**
   * The summary, for an article that has already been resolved.
   *
   * A `secret` article withholds its body, and the notes withhold their
   * words for the same reason: a note that says the fix did not work is
   * a note that carries what the reader had, and on a secret article
   * that is what the classification was raised for.
   *
   * The counts are not withheld. How many readers said the fix worked is
   * a number about the fix, not the words of a reader, and the ranking
   * reads it either way.
   *
   * The reveal is the article's own mechanism: the same query parameter,
   * and the reveal is written to the audit log.
   */
  private async summary(
    user: AuthenticatedUser,
    article: ArticleSelect,
    reveal: boolean,
  ): Promise<Verification> {
    const masks = masksBody(article.classification);

    if (masks && reveal) {
      await this.audit.recordSafely(user.id, 'article.reveal', 'article', article.id, {
        classification: article.classification,
        target: 'verifications',
      });
    }

    const withheld = masks && !reveal;

    const rows = await this.verifications.listForArticle(user, article.id);

    const worked = rows.filter((row) => row.outcome === 'worked').length;
    const mine = rows.find((row) => row.created_by === user.id)?.outcome ?? null;

    /**
     * The notes.
     *
     * Only the ones that say the fix did not work, and only the ones with
     * something in them: a note is required with those outcomes, so an
     * empty one is a record from before the rule, and there is nothing
     * to show for it.
     */
    const explained = rows.filter((row) => requiresNote(row.outcome) && row.note.trim());
    const names = await this.verifications.findAuthorNames(
      user,
      explained.map((row) => row.created_by),
    );

    const notes: VerificationNote[] = explained.map((row) => ({
      id: row.id,
      authorName: names.get(row.created_by) ?? 'Unknown',
      outcome: row.outcome,
      note: withheld ? '' : row.note,
      createdAt: row.created_at.toISOString(),
    }));

    const summary: Verification = { outcome: mine, count: worked, mine, notes };

    if (withheld) {
      summary.contentRestricted = true;
    }

    return summary;
  }
}
