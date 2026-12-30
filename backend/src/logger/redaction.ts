/**
 * What never reaches a line.
 *
 * The list is here rather than at each call site because a rule that is
 * written once is a rule that cannot be forgotten at one call site, and
 * the logger applies it to every path into the log rather than to the
 * paths somebody remembered.
 *
 * The header paths are exact, because a header has a name and a place:
 * `req.headers.authorization` is one field of one object.
 *
 * The credential paths are not exact, because a credential arrives
 * wherever the body that carried it is logged from. The key names are
 * known but the depth is not, so the depth is written out: one path per
 * level, each with the right number of wildcards in front of the key.
 */

/**
 * The keys whose value is a credential.
 *
 * The list is the names a credential hides behind, not the names of the
 * credentials themselves: `password` is a field in a body, `token` is a
 * field in a session, `connectionString` is a field in a configuration
 * object that was logged by accident.
 */
export const REDACTED_KEYS = [
  'password',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'secret',
  'api_key',
  'client_secret',
  'connectionString',
  'DATABASE_URL',
  'S3_SECRET_ACCESS_KEY',
  'authorization',
  'cookie',
] as const;

/**
 * How deep the redaction goes.
 *
 * The library matches one path segment per wildcard and has none that
 * matches any depth, so the depth cannot be written as one path. It is
 * written as one path per level instead: zero is the record itself, one
 * is a field of an object in the record, and so on.
 *
 * Three levels is where it stops, and it stops there because a log
 * record is flat: the application writes its own fields, and the only
 * nesting is a body a caller put in. A record nested deeper than that
 * means a record that should not have been written at all, and the fix
 * for that is not a wider redaction.
 */
export const REDACTION_DEPTHS = [0, 1, 2, 3] as const;

/**
 * The header paths, which name one field of one object.
 */
const HEADER_REDACTION_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["proxy-authorization"]',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
] as const;

/**
 * Every path the logger removes.
 */
export const REDACT_PATHS: string[] = [
  ...HEADER_REDACTION_PATHS,
  ...REDACTION_DEPTHS.flatMap((depth) => {
    const prefix = '*.'.repeat(depth);

    return REDACTED_KEYS.map((key) => `${prefix}${key}`);
  }),
];

/**
 * The redaction, as the logger takes it.
 *
 * The field is removed rather than replaced, so a censored value is not
 * left sitting in a log waiting for a reader to wonder what it was.
 */
export const REDACT_OPTIONS = {
  paths: REDACT_PATHS,
  censor: '[redacted]',
  remove: true,
};
