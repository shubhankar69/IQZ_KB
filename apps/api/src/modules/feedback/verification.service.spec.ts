import { describe, expect, it } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  VERIFICATION_NOTE_REQUIRED,
  type DataClassification,
} from '@iqz-kb/shared';
import { VerificationService } from './verification.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import type { ArticleSelect } from '../../db/types';

/**
 * Verifications.
 *
 * The rule under test is the one the API enforces: an answer that says the
 * fix did not work has to say why. "Worked" is one tap and needs no
 * words; the other two are a claim about the article, and a claim without
 * a reason is not something the author can act on.
 *
 * Two more rules are here: the author of the article may not judge their
 * own fix, and the note is scrubbed of credentials before it is written
 * down.
 */

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'dev@iqz.test',
  displayName: 'Dev User',
  role: 'developer',
  clientIds: [],
};

const ARTICLE_ID = '11111111-1111-4111-8111-111111111111';

interface Row {
  id: string;
  outcome: 'worked' | 'did_not_work' | 'different_cause';
  created_by: string;
  note: string;
  created_at: Date;
}

function article(classification: DataClassification = 'general_knowledge'): ArticleSelect {
  return {
    id: ARTICLE_ID,
    slug: 'a-slug',
    title: 'Connection pool exhausted under load',
    symptom: 'Pool exhausted',
    error_signature: '',
    error_fingerprint: null,
    error_fragment: '',
    root_cause: '',
    solution_md: '',
    code_text: '',
    classification,
    client_id: null,
    project_id: null,
    version_scope: null,
    status: 'published',
    duplicate_of_id: null,
    superseded_by_id: null,
    created_by: 'u9',
    updated_by: 'u9',
    deleted_at: null,
    deleted_by: null,
    published_by: null,
    published_at: null,
    view_count: 0,
    impression_count: 0,
    click_count: 0,
    created_at: new Date('2026-01-01T00:00:00Z'),
    updated_at: new Date('2026-02-01T00:00:00Z'),
  };
}

interface BuildOptions {
  rows?: Row[];
  classification?: DataClassification;
  /** Who wrote the article. The caller is somebody else unless it says so. */
  authorId?: string;
}

function build(options: BuildOptions = {}) {
  const recorded: Array<{ outcome: string; note: string }> = [];
  const audits: Array<{ action: string; entityId: string | null }> = [];

  const row = article(options.classification);
  row.created_by = options.authorId ?? 'u9';

  const articles = {
    resolveId: async () => row.id,
    resolve: async () => row,
  };

  const verifications = {
    record: async (
      _user: AuthenticatedUser,
      _articleId: string,
      outcome: string,
      note: string,
    ) => {
      recorded.push({ outcome, note });
    },
    listForArticle: async () => options.rows ?? [],
    findAuthorNames: async (_user: AuthenticatedUser, ids: string[]) =>
      new Map(ids.map((id) => [id, 'Ada Lovelace'])),
  };

  const audit = {
    recordSafely: async (
      _actor: string | null,
      action: string,
      _entityType: string,
      entityId: string | null,
    ) => {
      audits.push({ action, entityId });
      return true;
    },
  };

  const service = new VerificationService(
    articles as never,
    verifications as never,
    audit as never,
  );

  return { service, recorded, audits };
}

describe('recording a verification', () => {
  it('accepts "worked" with no note', async () => {
    const { service, recorded } = build();

    await service.verify(user, 'a-slug', 'worked', '');

    expect(recorded).toEqual([{ outcome: 'worked', note: '' }]);
  });

  it('refuses "did not work" with no note', async () => {
    const { service, recorded } = build();

    await expect(service.verify(user, 'a-slug', 'did_not_work', '')).rejects.toThrow(
      BadRequestException,
    );
    expect(recorded).toEqual([]);
  });

  it('refuses a note that is only whitespace', async () => {
    const { service, recorded } = build();

    await expect(service.verify(user, 'a-slug', 'did_not_work', '   ')).rejects.toThrow(
      VERIFICATION_NOTE_REQUIRED,
    );
    expect(recorded).toEqual([]);
  });

  it('refuses "different cause" with no note', async () => {
    const { service } = build();

    await expect(service.verify(user, 'a-slug', 'different_cause', '')).rejects.toThrow(
      VERIFICATION_NOTE_REQUIRED,
    );
  });

  it('takes the note with it, and trims it', async () => {
    const { service, recorded } = build();

    await service.verify(user, 'a-slug', 'did_not_work', '  the fix needs Spring Boot 3.1  ');

    expect(recorded).toEqual([
      { outcome: 'did_not_work', note: 'the fix needs Spring Boot 3.1' },
    ]);
  });
});

/**
 * The author judging their own fix.
 *
 * A verification is a report from somebody who tried the fix, and the
 * author has already written it. The count is what the ranking reads,
 * so a self-verification would be a way of promoting an article rather
 * than a way of describing one.
 */
describe('an author verifying their own article', () => {
  it('is refused', async () => {
    const { service } = build({ authorId: 'u1' });

    await expect(service.verify(user, 'a-slug', 'worked', '')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('records nothing', async () => {
    const { service, recorded } = build({ authorId: 'u1' });

    await expect(service.verify(user, 'a-slug', 'worked', '')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(recorded).toEqual([]);
  });

  it('says why in plain words', async () => {
    const { service } = build({ authorId: 'u1' });

    await expect(service.verify(user, 'a-slug', 'worked', '')).rejects.toThrow(
      /cannot verify your own fix/i,
    );
  });

  it('is allowed for somebody who is not the author', async () => {
    const { service, recorded } = build();

    await service.verify(user, 'a-slug', 'worked', '');

    expect(recorded).toEqual([{ outcome: 'worked', note: '' }]);
  });

  it('is refused for a viewer, whoever wrote the article', async () => {
    const { service, recorded } = build({ authorId: 'u2' });

    await expect(
      service.verify({ ...user, role: 'viewer' }, 'a-slug', 'worked', ''),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(recorded).toEqual([]);
  });
});

/**
 * A credential in a note.
 *
 * A note that says the fix did not work is the note most likely to carry
 * a password, because that is what the reader had in front of them.
 */
describe('a credential in a note', () => {
  it('is removed before the note is stored', async () => {
    const { service, recorded } = build();

    await service.verify(
      user,
      'a-slug',
      'did_not_work',
      'the pool was configured with password=hunter2',
    );

    const stored = recorded[0]?.note ?? '';
    expect(stored).not.toContain('hunter2');
    expect(stored).toContain('[redacted]');
  });

  it('is written to the audit log', async () => {
    const { service, audits } = build();

    await service.verify(
      user,
      'a-slug',
      'did_not_work',
      'the pool was configured with password=hunter2',
    );

    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('verification.redact');
    expect(audits[0]?.entityId).toBe(ARTICLE_ID);
  });

  it('leaves an ordinary note alone, and says nothing about it', async () => {
    const { service, recorded, audits } = build();

    await service.verify(user, 'a-slug', 'did_not_work', 'the pool size is overridden by the chart');

    expect(recorded).toEqual([
      { outcome: 'did_not_work', note: 'the pool size is overridden by the chart' },
    ]);
    expect(audits).toEqual([]);
  });
});

describe('the summary of a verification', () => {
  it('counts the ones that worked', async () => {
    const { service } = build({
      rows: [
        {
          id: 'v1',
          outcome: 'worked',
          created_by: 'u2',
          note: '',
          created_at: new Date('2026-01-01T00:00:00Z'),
        },
        {
          id: 'v2',
          outcome: 'worked',
          created_by: 'u3',
          note: '',
          created_at: new Date('2026-01-02T00:00:00Z'),
        },
      ],
    });

    const summary = await service.verificationSummary(user, 'a-slug');

    expect(summary.count).toBe(2);
    expect(summary.mine).toBeNull();
  });

  it('carries the notes that say why it did not work', async () => {
    const { service } = build({
      rows: [
        {
          id: 'v1',
          outcome: 'did_not_work',
          created_by: 'u2',
          note: 'the fix needs Spring Boot 3.1',
          created_at: new Date('2026-01-02T00:00:00Z'),
        },
        {
          id: 'v2',
          outcome: 'worked',
          created_by: 'u3',
          note: '',
          created_at: new Date('2026-01-03T00:00:00Z'),
        },
      ],
    });

    const summary = await service.verificationSummary(user, 'a-slug');

    expect(summary.notes).toEqual([
      {
        id: 'v1',
        authorName: 'Ada Lovelace',
        outcome: 'did_not_work',
        note: 'the fix needs Spring Boot 3.1',
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ]);
  });

  it('says what this developer said', async () => {
    const { service } = build({
      rows: [
        {
          id: 'v1',
          outcome: 'different_cause',
          created_by: 'u1',
          note: 'it was a disk full, not the fix',
          created_at: new Date('2026-01-02T00:00:00Z'),
        },
      ],
    });

    const summary = await service.verificationSummary(user, 'a-slug');

    expect(summary.mine).toBe('different_cause');
  });
});

/**
 * The notes on a `secret` article.
 *
 * A note is a reader saying what they had, and on a secret article that
 * is what the classification was raised for. The counts are not
 * withheld: how many readers said the fix worked is a number about the
 * fix, and the ranking reads it either way.
 */
describe('the notes on a secret article', () => {
  const rows: Row[] = [
    {
      id: 'v1',
      outcome: 'did_not_work',
      created_by: 'u2',
      note: 'the pool was configured with password=hunter2',
      created_at: new Date('2026-01-02T00:00:00Z'),
    },
  ];

  it('says nothing until the reader asks', async () => {
    const { service } = build({ rows, classification: 'secret' });

    const summary = await service.verificationSummary(user, 'a-slug');

    expect(summary.notes[0]?.note).toBe('');
    expect(summary.contentRestricted).toBe(true);
  });

  it('gives the notes back when the reveal is asked for', async () => {
    const { service } = build({ rows, classification: 'secret' });

    const summary = await service.verificationSummary(user, 'a-slug', true);

    expect(summary.notes[0]?.note).toContain('hunter2');
    expect(summary.contentRestricted).toBeUndefined();
  });

  it('writes the reveal to the audit log', async () => {
    const { service, audits } = build({ rows, classification: 'secret' });

    await service.verificationSummary(user, 'a-slug', true);

    expect(audits).toHaveLength(1);
    expect(audits[0]?.action).toBe('article.reveal');
  });

  it('does not write a reveal for a reader who did not ask', async () => {
    const { service, audits } = build({ rows, classification: 'secret' });

    await service.verificationSummary(user, 'a-slug');

    expect(audits).toEqual([]);
  });

  it('still counts the readers who said it worked', async () => {
    const { service } = build({
      rows: [
        ...rows,
        {
          id: 'v2',
          outcome: 'worked' as const,
          created_by: 'u3',
          note: '',
          created_at: new Date('2026-01-03T00:00:00Z'),
        },
      ],
      classification: 'secret',
    });

    const summary = await service.verificationSummary(user, 'a-slug');

    expect(summary.count).toBe(1);
  });
});
