import type { Prisma } from '@prisma/client';
import type { DataClassification, Role } from '../shared';

/**
 * The row types.
 *
 * Prisma generates the shape of every table, so there is no second
 * description of the schema to keep in step with the first. What is left
 * here are the names the code above the repository layer already uses,
 * pointed at Prisma's generated types.
 *
 * A row is the model with its relations left out. Prisma's default
 * selection returns the columns and nothing else, which is what a
 * repository returns and what the mappers above it expect.
 *
 * The two `tsvector` columns on `articles` are not in any of these. Prisma
 * cannot represent the type, so it leaves them out of the payload, and
 * the only code that reads them reads them through raw SQL.
 */

type Row<T> = T extends { scalars: infer S } ? S : never;

/**
 * The columns that are plain text in the database but a closed set in
 * the application.
 *
 * Some of the columns are `text` rather than an enum, because the
 * database is not the only writer of them: a role is asserted by the
 * identity provider, and a scan status is written by whatever scanned
 * the file. Prisma types a text column as `string`, which is wider than
 * the application allows.
 *
 * The narrowing is here, once, rather than at every place that reads
 * them. Where the database carries a CHECK constraint the narrowing is
 * the database's promise, not a guess.
 */
type Narrowed<Row, Overrides> = Omit<Row, keyof Overrides> & Overrides;

/**
 * The user's roles.
 *
 * `identity_role` and `role_override` carry a CHECK constraint that
 * admits only the four roles. `role` is written only by the application,
 * and it is one of the four for every row the application has written.
 */
export type UserSelect = Narrowed<
  UserRow,
  {
    role: Role;
    identity_role: Role | null;
    role_override: Role | null;
  }
>;

/** The user row, as the database hands it back. */
export type UserRow = Row<Prisma.$usersPayload>;

/**
 * The user row, with its roles as the roles the application knows.
 *
 * This is where the promise is taken. The roles are narrowed once, at
 * the boundary between the database and the application, rather than at
 * every place that reads them: the two columns that the identity
 * provider can write carry a CHECK constraint, and the third is written
 * by the application itself.
 */
export function asUser(row: UserRow): UserSelect {
  return {
    ...row,
    role: row.role as Role,
    identity_role: row.identity_role as Role | null,
    role_override: row.role_override as Role | null,
  };
}

/**
 * The states an attachment can be in.
 *
 * Neither column carries a CHECK constraint; they are written by the
 * uploader and by whatever scanned the file.
 */
export type AttachmentSelect = Narrowed<
  AttachmentRow,
  {
    scan_status: 'pending' | 'clean' | 'flagged' | 'blocked';
    status: 'pending' | 'ready' | 'failed';
  }
>;

/** The attachment row, as the database hands it back. */
export type AttachmentRow = Row<Prisma.$attachmentsPayload>;

/**
 * The attachment row, with its states as the states the application
 * knows.
 */
export function asAttachment(row: AttachmentRow): AttachmentSelect {
  return {
    ...row,
    scan_status: row.scan_status as AttachmentSelect['scan_status'],
    status: row.status as AttachmentSelect['status'],
  };
}

/** Where a grant came from. */
export type UserClientAccessSelect = Narrowed<
  Row<Prisma.$user_client_accessPayload>,
  { source: 'keycloak' | 'manual' }
>;

export type ClientSelect = Row<Prisma.$clientsPayload>;
export type ProjectSelect = Row<Prisma.$projectsPayload>;
export type ArticleSelect = Row<Prisma.$articlesPayload>;
export type ArticleShareLinkSelect = Row<Prisma.$article_share_linksPayload>;
export type CommentSelect = Row<Prisma.$commentsPayload>;
export type TagSelect = Row<Prisma.$tagsPayload>;
export type SearchQuerySelect = Row<Prisma.$search_queriesPayload>;
export type CodeBlockSelect = Row<Prisma.$article_code_blocksPayload>;
export type RevisionSelect = Row<Prisma.$article_revisionsPayload>;
export type VerificationSelect = Row<Prisma.$verificationsPayload>;
export type BookmarkSelect = Row<Prisma.$bookmarksPayload>;
export type ArticleViewSelect = Row<Prisma.$article_viewsPayload>;
export type ArticleTagSelect = Row<Prisma.$article_tagsPayload>;
export type ArticleImpressionSelect = Row<Prisma.$article_impressionsPayload>;
export type TagAliasSelect = Row<Prisma.$tag_aliasesPayload>;
export type TagSimilarityIgnoreSelect = Row<Prisma.$tag_similarity_ignoresPayload>;
export type AuditLogSelect = Row<Prisma.$audit_logPayload>;

/**
 * The article row, as the code writes it.
 *
 * The columns the database fills in are not required, and the ones the
 * caller must supply are. Prisma says the same thing with its own
 * types, and those are used where a write is described.
 */
export type ArticleRow = ArticleSelect;

/**
 * What a caller may write.
 *
 * The unchecked variant, because a repository writes rows and not
 * relations: it names `client_id` rather than a nested `clients` object.
 */
export type ArticleInsert = Prisma.articlesUncheckedCreateInput;

/** What a caller may change. */
export type ArticleUpdate = Prisma.articlesUncheckedUpdateInput;

/**
 * The classification of a row.
 *
 * It is an enum in the database, so Prisma knows it, but the shared
 * package is where the application keeps its vocabulary and the two have
 * to be the same one.
 */
export type Classification = DataClassification;
