import type { Prisma, PrismaClient } from '@prisma/client';
import { currentShareTokenHash } from '../common/share-token';

/**
 * How long a transaction may run before it is rolled back.
 *
 * Prisma's default is five seconds, which is short for the search and
 * the analytics queries: they are the ones that read the whole article
 * table through a trigram index, and on a cold cache they are the
 * slowest statements in the system.
 */
const TRANSACTION_TIMEOUT_MS = 30_000;

/**
 * How long a transaction waits for a connection before it gives up.
 *
 * Every query goes through a transaction, and every transaction holds one
 * connection for as long as it runs. When many requests arrive at once
 * they queue for a connection, and the queue is short enough that a
 * request should wait rather than fail.
 */
const TRANSACTION_MAX_WAIT_MS = 10_000;

/**
 * Run a callback as a specific user, with Row Level Security applied.
 *
 * `app.user_id` is set transaction-locally, so it applies to every query
 * in this transaction and evaporates afterwards. Pooled connections
 * therefore never carry one user's identity into another user's query.
 *
 * `app.share_token_hash` is set the same way, and only when the request
 * carried a share link's token (migration 032). The two travel together
 * because the policies read them together: the token admits one article
 * to the reader the id names, and nothing else. An empty setting means
 * no token, which is what every request without a link has always had.
 *
 * This is the single place application queries should go through. Anything
 * that bypasses it runs without RLS.
 *
 * The callback is handed the transaction, and every query it makes runs
 * on the same connection, which is what makes the setting mean anything.
 * A query made on the client instead of on the transaction would run on
 * whichever connection the pool hands out, and would not be scoped.
 */
export async function withUser<T>(
  db: PrismaClient,
  userId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const shareTokenHash = currentShareTokenHash() ?? '';

  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`
        select
          set_config('app.user_id', ${userId}, true),
          set_config('app.share_token_hash', ${shareTokenHash}, true)`;
      return fn(tx);
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: TRANSACTION_MAX_WAIT_MS },
  );
}
