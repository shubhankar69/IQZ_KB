import 'dotenv/config';
import { defineConfig } from 'prisma/config';

/**
 * The Prisma CLI's configuration.
 *
 * The connection URL lives here and not in `prisma/schema.prisma`, because
 * the schema describes the data and this describes where the tool talks
 * to. The URL is the migration one: the CLI needs to create a shadow
 * database and drop tables when it works out a migration, and the
 * application role is not allowed to do either.
 *
 * That has a consequence worth knowing. The CLI talks to
 * `DATABASE_MIGRATION_URL` and not to `DATABASE_URL`, so pointing it at
 * a particular database means setting *both*: setting only
 * `DATABASE_URL` leaves the CLI talking to the migration database, and
 * it will say so by doing something else.
 *
 * The fallback matters. `prisma generate` runs during a build, where
 * there is no database and no environment file, and it must not fail
 * because of it: it writes the client, it does not talk to the database.
 */
const url =
  process.env.DATABASE_MIGRATION_URL ||
  process.env.DATABASE_URL ||
  'postgresql://iqz_admin:iqz_admin_dev@localhost:5432/iqz_kb';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url,
  },
});
