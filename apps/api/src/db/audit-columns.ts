/**
 * The audit columns, for a write.
 *
 * Every table in the system carries the same six columns, and every write
 * to every table has to fill in the ones that apply to it. Written out at
 * each call site, the six columns would be filled in six slightly
 * different ways, and the table that forgot one would be the one nobody
 * noticed.
 *
 * So the three shapes a write can have are written down once, here.
 */

/**
 * The stamp for a row being written.
 *
 * A row that has just been created has been changed exactly once, so it
 * is both the creation and the last update: the same moment, the same
 * hand.
 *
 * `userId` is null for a row nobody created: a user record asserted by
 * the identity provider, or a grant reconciled from a Keycloak group.
 * Those rows have an author, but not one that is a person in this
 * system.
 */
export function createStamp<UserId extends string | null>(userId: UserId, now: Date = new Date()) {
  return {
    created_at: now,
    created_by: userId,
    updated_at: now,
    updated_by: userId,
  };
}

/**
 * The stamp for a row being changed.
 *
 * The creation is left alone: it says when the row was written, which
 * has not changed.
 */
export function updateStamp<UserId extends string | null>(userId: UserId, now: Date = new Date()) {
  return {
    updated_at: now,
    updated_by: userId,
  };
}

/**
 * The stamp for a row being deleted.
 *
 * The row is kept (it is stamped, and the Row Level Security policies
 * hide it) so that the deletion itself is on the record rather than
 * only the absence of the row.
 */
export function deleteStamp<UserId extends string | null>(userId: UserId, now: Date = new Date()) {
  return {
    deleted_at: now,
    deleted_by: userId,
  };
}

/**
 * The stamp for bringing a deleted row back.
 *
 * Bookmarking an article you bookmarked before, or granting a client you
 * have been granted before, finds the row that is still there and makes
 * it live again rather than failing on the row that is in the way.
 */
export function undeleteStamp<UserId extends string | null>(userId: UserId, now: Date = new Date()) {
  return {
    deleted_at: null,
    deleted_by: null,
    ...updateStamp(userId, now),
  };
}
