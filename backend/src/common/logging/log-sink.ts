/**
 * The shape of a place to write a record.
 *
 * The code that writes to the log does not need to know which logger it
 * is writing to, and it should not have to: the logger's own types carry
 * a generic parameter for custom levels, and a module that took the
 * logger by its own type would have to agree with that parameter to be
 * assignable. A small interface of its own says what the code actually
 * does, which is write a record at a level, and nothing more.
 *
 * A record is a plain object. The keys are the ones the log uses, and
 * the values are the ones the caller means: a string, a number, a
 * boolean, or a value nested under them.
 */
export interface LogSink {
  trace(record: Record<string, unknown>): void;
  debug(record: Record<string, unknown>): void;
  info(record: Record<string, unknown>): void;
  warn(record: Record<string, unknown>): void;
  error(record: Record<string, unknown>): void;
  fatal(record: Record<string, unknown>): void;
}
