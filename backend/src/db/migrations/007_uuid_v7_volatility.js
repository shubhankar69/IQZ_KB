/**
 * Fix the UUID v7 generator's volatility.
 *
 * `uuid_generate_v7()` was declared IMMUTABLE, which tells PostgreSQL the
 * function returns the same value for the same inputs. It does not: it wraps
 * a random UUID. PostgreSQL is therefore free to evaluate it once per
 * statement and reuse the result for every row, and for a multi-row
 * INSERT ... VALUES it does exactly that.
 *
 * The symptom was a primary key collision:
 *
 *     duplicate key value violates unique constraint "article_code_blocks_pkey"
 *
 * The API replaces an article's code blocks in a single multi-row insert,
 * so editing any article whose fix contained more than one code block
 * failed with a 500. The seed script did not hit it because it inserts the
 * blocks one statement at a time.
 *
 * A function that generates random values must be VOLATILE. This recreates
 * it with the correct volatility; the body is unchanged.
 */

/** @type {import('knex').Knex} */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION uuid_generate_v7()
    RETURNS UUID AS $$
    DECLARE
        uuid_var UUID;
    BEGIN
        uuid_var := uuid_generate_v4();
        -- Set the version nibble to 7 and the variant bits to RFC 4122.
        RETURN encode(
            set_byte(
                set_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 6, (get_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 6) & 0x0F) | 0x70),
                8,
                (get_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 8) & 0x3F) | 0x80
            ),
            'hex'
        )::UUID;
    END;
    $$ LANGUAGE plpgsql VOLATILE;
  `);
};

/**
 * Restores the IMMUTABLE declaration. It is recorded for completeness, but
 * running it down reintroduces the primary key collision described above.
 */
exports.down = async function down(knex) {
  await knex.raw(`
    CREATE OR REPLACE FUNCTION uuid_generate_v7()
    RETURNS UUID AS $$
    DECLARE
        uuid_var UUID;
    BEGIN
        uuid_var := uuid_generate_v4();
        RETURN encode(
            set_byte(
                set_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 6, (get_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 6) & 0x0F) | 0x70),
                8,
                (get_byte(decode(replace(uuid_var::text, '-', ''), 'hex'), 8) & 0x3F) | 0x80
            ),
            'hex'
        )::UUID;
    END;
    $$ LANGUAGE plpgsql IMMUTABLE;
  `);
};
