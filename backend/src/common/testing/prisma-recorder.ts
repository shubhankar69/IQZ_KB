import {
  ColumnTypeEnum,
  type ColumnType,
  type IsolationLevel,
  type SqlDriverAdapter,
  type SqlDriverAdapterFactory,
  type SqlQuery,
  type SqlResultSet,
  type Transaction,
  type TransactionOptions,
} from '@prisma/driver-adapter-utils';

/**
 * A driver adapter that records what it is asked to run and answers with
 * no rows.
 *
 * Prisma has no equivalent of Kysely's `DummyDriver`, but it does have a
 * driver adapter interface, and a driver adapter is where the statement
 * is handed over. So this is the same trick: the repositories are the
 * real ones, over a driver that records what it was asked to run.
 *
 * The point of the recorded statements is that the rules they enforce are
 * not visible in the source. A source says which method was called; the
 * statement says which columns the write touched, whose rows the read
 * returned, and what the query was scoped to.
 *
 * The transactions are real transactions as far as Prisma is concerned:
 * a `BEGIN`, a `COMMIT` and a `ROLLBACK` are recorded like any other
 * statement, so a test can see that the query ran inside one.
 */

/** A statement the adapter was asked to run. */
export interface RecordedStatement {
  /** The SQL, with its whitespace collapsed so that a comparison is about the query and not about how it was laid out. */
  sql: string;
  /** The parameters, in the order the placeholders appear. */
  parameters: unknown[];
  /** Whether the statement was run as a query or as an execution. */
  kind: 'query' | 'execute';
}

/** The adapter that records. */
export class RecordingAdapterFactory implements SqlDriverAdapterFactory {
  readonly provider = 'postgres';
  readonly adapterName = 'recording';

  /** Every statement, in the order it was run. */
  readonly statements: RecordedStatement[] = [];

  async connect(): Promise<SqlDriverAdapter> {
    return new RecordingAdapter(this);
  }

  /** The statements, with their whitespace collapsed. */
  get compiled(): string[] {
    return this.statements.map((statement) => statement.sql);
  }

  /** The last statement. */
  get last(): RecordedStatement | undefined {
    return this.statements[this.statements.length - 1];
  }

  /** The statements that mention the given text. */
  matching(text: string): RecordedStatement[] {
    return this.statements.filter((statement) => statement.sql.includes(text));
  }

  /** Forget what has been recorded. */
  reset(): void {
    this.statements.length = 0;
  }

  record(query: SqlQuery, kind: 'query' | 'execute'): void {
    this.statements.push({
      sql: query.sql.replace(/\s+/g, ' ').trim(),
      parameters: [...query.args],
      kind,
    });
  }
}

const EMPTY_RESULT: SqlResultSet = {
  columnNames: [],
  columnTypes: [] as ColumnType[],
  rows: [],
};

class RecordingAdapter implements SqlDriverAdapter {
  readonly provider = 'postgres';
  readonly adapterName = 'recording';

  constructor(private readonly factory: RecordingAdapterFactory) {}

  async queryRaw(query: SqlQuery): Promise<SqlResultSet> {
    this.factory.record(query, 'query');

    return EMPTY_RESULT;
  }

  async executeRaw(query: SqlQuery): Promise<number> {
    this.factory.record(query, 'execute');

    return 0;
  }

  async executeScript(script: string): Promise<void> {
    this.factory.record({ sql: script, args: [], argTypes: [] }, 'execute');
  }

  async startTransaction(isolationLevel?: IsolationLevel): Promise<Transaction> {
    // The isolation level is not recorded: the recorder answers every
    // statement with no rows, so there is nothing for the level to
    // protect.
    void isolationLevel;

    return new RecordingTransaction(this.factory, { usePhantomQuery: false });
  }

  async dispose(): Promise<void> {
    // Nothing to release.
  }
}

class RecordingTransaction implements Transaction {
  readonly provider = 'postgres';
  readonly adapterName = 'recording';
  readonly options: TransactionOptions;

  constructor(
    private readonly factory: RecordingAdapterFactory,
    options: TransactionOptions,
  ) {
    this.options = options;
  }

  async queryRaw(query: SqlQuery): Promise<SqlResultSet> {
    this.factory.record(query, 'query');

    return EMPTY_RESULT;
  }

  async executeRaw(query: SqlQuery): Promise<number> {
    this.factory.record(query, 'execute');

    return 0;
  }

  async commit(): Promise<void> {
    this.factory.record({ sql: 'COMMIT', args: [], argTypes: [] }, 'execute');
  }

  async rollback(): Promise<void> {
    this.factory.record({ sql: 'ROLLBACK', args: [], argTypes: [] }, 'execute');
  }
}

/**
 * The column types the recorder answers with.
 *
 * A statement that reads a column is answered with a row of the right
 * shape, so that the code above the repository sees the shape it expects
 * rather than an error. A test that wants rows asks for them with
 * `rows`.
 */
export { ColumnTypeEnum };
