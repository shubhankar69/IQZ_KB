import type { Prisma } from '@prisma/client';

/**
 * A Prisma statement, in the shape `pg` wants.
 *
 * Prisma's `Sql` fragment carries its values apart from its text and
 * marks the places they go with `?`. Postgres marks them with `$1`, and
 * a statement has to be in one dialect or the other.
 *
 * The text is rebuilt from the fragment's own parts rather than by
 * replacing `?` in it, because a `?` inside a string literal is a `?`
 * and not a placeholder. The fragment knows which is which.
 */
export interface PositionalSql {
  /** The statement, with `$1`, `$2`, ... for the parameters. */
  text: string;
  /** The parameters, in the order the placeholders appear. */
  parameters: unknown[];
}

/**
 * Rebuild a Prisma statement as a positional one.
 */
export function toPositional(query: Prisma.Sql): PositionalSql {
  const strings = query.strings;
  const values = query.values;

  let text = strings[0] ?? '';
  const parameters: unknown[] = [];

  for (let index = 0; index < values.length; index += 1) {
    parameters.push(values[index]);
    text += `$${index + 1}`;
    text += strings[index + 1] ?? '';
  }

  return { text, parameters };
}
