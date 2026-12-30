/* eslint-disable @typescript-eslint/no-var-requires */
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const MIGRATION_URL =
  process.env.DATABASE_MIGRATION_URL ||
  'postgres://iqz_admin:iqz_admin_dev@localhost:5432/iqz_kb';

module.exports = {
  client: 'pg',
  connection: MIGRATION_URL,
  migrations: {
    directory: path.join(__dirname, 'src', 'db', 'migrations'),
    extension: 'js',
    tableName: 'knex_migrations',
  },
  pool: { min: 1, max: 4 },
};
