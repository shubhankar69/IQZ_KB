import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { loadEnvFile } from '../../config/env';
import { withUtcTimeZone } from '../../db/prisma';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { TagAliasRepository } from './tag-alias.repository';

/**
 * The aliases that point at a tag.
 *
 * An alias records a spelling rather than a row, so the alias outlives
 * the tag it names. That is the point of it: `springboot` still resolves
 * to `spring-boot` after the merge, because the merge deleted the row
 * the old spelling used to be.
 *
 * It is also why a tag cannot be deleted while an alias points at it: the
 * spelling would resolve to nothing, and the next article that used it
 * would be filed under a brand new free-form tag that appears in no
 * taxonomy list.
 *
 * The suite skips itself when there is no database to talk to, so a
 * checkout without one still has a green test run.
 */

loadEnvFile();

const appUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;

const hasDatabase = Boolean(appUrl && migrationUrl);

describe.skipIf(!hasDatabase)('the aliases that point at a tag', () => {
  let admin: Client;
  let db: PrismaClient;
  let pool: Pool;
  let repository: TagAliasRepository;
  let reader: AuthenticatedUser;
  let tagId: string;
  let otherTagId: string;
  let aliasSlug: string;
  let otherAliasSlug: string;

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationUrl });
    await admin.connect();

    const users = await admin.query(
      'select id, email from users where deleted_at is null order by created_at limit 1',
    );

    reader = {
      id: users.rows[0].id,
      keycloakSub: 'test',
      email: users.rows[0].email ?? 'test@iqz.test',
      displayName: 'Test',
      role: 'developer',
      clientIds: [],
    };

    const tags = await admin.query(
      'select id from tags where deleted_at is null order by created_at limit 2',
    );

    tagId = tags.rows[0].id;
    otherTagId = tags.rows[1].id;

    /**
     * The two aliases a merge leaves behind.
     *
     * A merge records the slug of the tag that went away, pointing at the
     * tag that stayed. So the alias is on the *surviving* tag, and it is
     * the surviving tag whose deletion would leave the alias resolving
     * to nothing.
     */
    aliasSlug = `an-alias-${Date.now()}`;
    otherAliasSlug = `another-alias-${Date.now()}`;

    pool = new Pool({ connectionString: withUtcTimeZone(appUrl!) });
    db = new PrismaClient({ adapter: new PrismaPg(pool) });

    repository = new TagAliasRepository(db);

    await admin.query(
      'insert into tag_aliases (alias_slug, canonical_tag_id) values ($1, $2)',
      [aliasSlug, tagId],
    );

    await admin.query(
      'insert into tag_aliases (alias_slug, canonical_tag_id) values ($1, $2)',
      [otherAliasSlug, otherTagId],
    );
  });

  afterAll(async () => {
    if (aliasSlug) {
      await admin.query('delete from tag_aliases where alias_slug = $1', [aliasSlug]);
    }

    if (otherAliasSlug) {
      await admin.query('delete from tag_aliases where alias_slug = $1', [otherAliasSlug]);
    }

    await db.$disconnect();
    await pool.end();
    await admin.end();
  });

  it('finds the alias that points at the tag', async () => {
    const aliases = await repository.findForCanonical(reader, tagId);

    expect(aliases).toContain(aliasSlug);
  });

  it('finds only the aliases that point at that tag', async () => {
    const aliases = await repository.findForCanonical(reader, tagId);

    expect(aliases).not.toContain(otherAliasSlug);
  });

  it('finds nothing for a tag that nothing points at', async () => {
    const aliases = await repository.findForCanonical(
      reader,
      '6f1d2c3b-4a59-4e6f-8b7c-9d0e1f2a3b4c',
    );

    expect(aliases).toEqual([]);
  });
});
