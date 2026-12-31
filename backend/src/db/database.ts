import type { Prisma, PrismaClient } from '@prisma/client';
import { currentShareTokenHash } from '../common/share-token';

/**
 * How long a single statement may run before the server stops it.
 *
 * This is the bound that actually protects the service, and it is set on
 * the session rather than on the transaction, because a transaction's
 * lifetime and a statement's lifetime are two different things.
 *
 * Prisma's transaction timeout is not a statement timeout. It is checked
 * between operations, so a statement that is already running is not
 * interrupted: it runs to completion, and the transaction is then rolled
 * back and the commit refused. A single slow statement therefore does
 * the whole of its work and then fails, which is the worst of both.
 *
 * The server's own `statement_timeout` does interrupt a statement that
 * is still running, which is what is wanted here.
 *
 * The number is generous on purpose. The target is a search under 200 ms
 * at p95 (docs/ARCHITECTURE.md), which is about a hundred and fifty
 * times smaller than this. The bound is not there to hold a legitimate
 * query down; it is there so that a query which has stopped being a
 * query does not hold a connection for ever.
 */
const STATEMENT_TIMEOUT_MS = 30_000;

/**
 * How long a transaction may run before it is rolled back.
 *
 * This is the backstop above the statement timeout rather than the
 * bound itself, so it is set higher: a transaction that makes several
 * statements is allowed to take longer than any one of them, and the
 * statement timeout is the one that should fire first, because it says
 * what happened.
 */
const TRANSACTION_TIMEOUT_MS = 45_000;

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
 * `statement_timeout` is set the same way. It is transaction-local, so it
 * covers the statements this transaction makes and nothing else: the
 * maintenance sweeps, which are allowed to run long, keep the server's
 * own allowance.
 *
 * This is the single place application queries should go through. Anything
 * that bypasses it runs without the identity, and so without the
 * policies.
 *
 * The identity is not the whole of the access model, and it is not the
 * part that decides what a reader may see. The rules are in
 * `db/visibility.ts` and every query carries them: the identity here is
 * the backstop for a query that forgets, and the rules are what make the
 * answer the same whether the application connects as a role the
 * policies apply to or as one they do not.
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
          set_config('app.share_token_hash', ${shareTokenHash}, true),
          set_config('statement_timeout', ${String(STATEMENT_TIMEOUT_MS)}, true)`;
      return fn(tx);
    },
    { timeout: TRANSACTION_TIMEOUT_MS, maxWait: TRANSACTION_MAX_WAIT_MS },
  );
}
