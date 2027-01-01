import { Prisma, PrismaClient } from '@prisma/client';
import { withUser } from './database';
import type { AuthenticatedUser } from '../common/authenticated-user';

/**
 * Reading other people's display names.
 *
 * The `users` table holds the email address, the Keycloak subject and the
 * role, none of which is everybody's business.
 *
 * But an article carries an author and a comment carries a writer, and both
 * have to show a *name* to everyone who reads them.
 *
 * `app_display_names` is a `SECURITY DEFINER` helper that exposes the
 * display name and nothing else: the email address, the Keycloak subject
 * and the role stay behind it. A display name is what the article list and
 * the comment thread already show, so publishing it is not a new
 * disclosure, and a join that asked for the name could be widened to ask
 * for the email by accident.
 *
 * See migration 009.
 */

interface DisplayNameRow {
  id: string;
  display_name: string;
}

/**
 * The display names of the given users, keyed by user id.
 *
 * A user with no row (deleted, or never provisioned) is simply absent
 * from the map. Callers decide what to render in their place.
 */
export async function displayNames(
  db: PrismaClient,
  user: AuthenticatedUser,
  userIds: string[],
): Promise<Map<string, string>> {
  return withUser(db, user.id, (tx) => displayNamesIn(tx, userIds));
}

/**
 * The display names, on a transaction the caller already holds.
 *
 * A caller that is already in a transaction should use this rather than
 * `displayNames`, because the second one opens a transaction of its own:
 * the two would run under two different snapshots, and the request would
 * hold two connections at once.
 */
export async function displayNamesIn(
  tx: Prisma.TransactionClient,
  userIds: string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;

  const rows = await tx.$queryRaw<DisplayNameRow[]>`
    select id, display_name
      from app_display_names(array[${Prisma.join(userIds)}]::uuid[])
  `;

  for (const row of rows) {
    names.set(row.id, row.display_name);
  }

  return names;
}
