import { describe, expect, it } from 'vitest';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { searchQuery } from './search-query';
import { HIGHLIGHT_END, HIGHLIGHT_START } from './excerpt';
import type { ClassifiedQuery } from './search.types';

/**
 * The search's SQL is built out of fragments, and a fragment that is
 * missing a comma is not a type error: it is a 500 at runtime, on the one
 * request the product exists for. Reading the fragments is the only way
 * to catch that without a database.
 *
 * Prisma builds the statement as a `Sql` fragment, which carries the
 * SQL with `?` for the placeholders and the values beside it. That is
 * what these tests read.
 */

const classified: ClassifiedQuery = {
  kind: 'stack_trace',
  raw: 'java.sql.SQLException: boom',
  terms: 'java.sql.SQLException boom',
  fragment: 'java.sql.SQLException boom',
  fingerprint: 'abc123',
  normalized: 'java.sql.SQLException boom',
  exceptionClass: 'java.sql.SQLException',
};

const weights = {
  textRank: 0.45,
  fingerprintExact: 0.25,
  verificationRate: 0.15,
  recency: 0.1,
  popularity: 0.05,
};

const penalties = { outdated: 0.5 };

/** The developer doing the search, whose own verdict each result carries. */
const READER_ID = '22222222-2222-2222-2222-222222222222';

/** A client the reader has been granted. */
const GRANTED_CLIENT = '44444444-4444-4444-4444-444444444444';

/**
 * The reader, as the search sees them.
 *
 * An ordinary developer, so the secret-article scope applies to the query
 * these tests compile, and so does the read rules: a developer sees the
 * clients they have been granted and not the ones they have not.
 */
const READER = {
  id: READER_ID,
  role: 'developer',
  clientIds: [GRANTED_CLIENT],
} as unknown as AuthenticatedUser;

/** A curator, who may discover every secret article. */
const CURATOR = {
  id: READER_ID,
  role: 'editor',
  clientIds: [],
} as unknown as AuthenticatedUser;

/**
 * The statement, with its whitespace collapsed.
 *
 * The fragments are indented for readability, so the statement has
 * newlines and indentation in it. Collapsing them makes the assertions
 * about the *structure* of the query rather than about how it happens to
 * be laid out.
 */
function compile(query: ReturnType<typeof searchQuery>) {
  return {
    sql: query.sql.replace(/\s+/g, ' ').trim(),
    parameters: [...query.values],
  };
}

function search(
  classifiedQuery: ClassifiedQuery = classified,
  filters: Record<string, string> = {},
  tagIds: string[] = [],
  limit = 20,
  offset = 0,
) {
  return compile(
    searchQuery(
      classifiedQuery,
      READER,
      filters,
      tagIds,
      limit,
      offset,
      weights,
      penalties,
      548,
      5,
    ),
  );
}

describe('the search SQL', () => {
  it('opens with the common table expressions', () => {
    const { sql } = search();

    expect(sql).toMatch(/^WITH p AS \(/);
    expect(sql).toContain('matched AS');
  });

  it('separates the common table expressions with commas', () => {
    const { sql } = search();

    // Every expression after the first is introduced by a comma. Without
    // one the query is a syntax error, and the only symptom is a 500 on
    // every search.
    expect(sql).toContain(', matched AS');
    expect(sql).toContain(', scored AS');
    expect(sql).toContain(', page AS');
    expect(sql).toContain(', results AS');
    expect(sql).toContain(', tag_facets AS');
    expect(sql).toContain(', client_facets AS');
    expect(sql).toContain(', project_facets AS');
    expect(sql).toContain(', totals AS');
  });

  it('reads the results and the three facets from the same matched set', () => {
    const { sql } = search();

    // A facet that counted a different set than the results listed would
    // be a lie told to the user, so all four have to read one set.
    expect(sql).toContain('FROM matched m');
    expect(sql).toContain('FROM matched');
  });

  it('evaluates the matched set once', () => {
    const { sql } = search();

    /**
     * The set is read five times in one statement: by the scoring, by the
     * three facets and by the total. Without `MATERIALIZED` Postgres is
     * free to compute it five times, which is what it used to do, once
     * per statement.
     */
    expect(sql).toContain('matched AS MATERIALIZED');
  });

  it('answers the whole search in one statement', () => {
    const { sql } = search();

    // The results, the three facets and the total all come back from the
    // same statement, tagged with what they are.
    expect(sql).toContain("'result'::text AS kind");
    expect(sql).toContain("'tag'::text");
    expect(sql).toContain("'client'::text");
    expect(sql).toContain("'project'::text");
    expect(sql).toContain("'total'::text");
  });

  it('counts the total over the whole matched set, not over the page', () => {
    const { sql } = search();

    // The total has to survive a page that comes back empty, or a search
    // that matched hundreds would be reported as having matched nothing.
    expect(sql).toContain('count(*)::int AS total FROM matched');
  });

  it('keeps the secret articles out of the results of an ordinary reader', () => {
    const { sql } = search();

    // An ordinary reader discovers the secret articles they wrote and
    // nothing else, so the query says exactly that.
    expect(sql).toContain(`("a"."classification" <> 'secret' OR "a"."created_by" = `);
  });

  it('finds every secret article for a curator', () => {
    const { sql } = compile(
      searchQuery(
        classified,
        CURATOR,
        {},
        [],
        20,
        0,
        weights,
        penalties,
        548,
        5,
      ),
    );

    // A curator holds the whole knowledge base, so the clause is not
    // applied to them at all.
    expect(sql).not.toContain(`"a"."classification" <> 'secret'`);
  });

  it('adds the client and project filters when they are given', () => {
    const { sql } = search(
      classified,
      { clientId: 'client-id', projectId: 'project-id' },
    );

    expect(sql).toContain('a.client_id =');
    expect(sql).toContain('a.project_id =');
  });

  /**
   * The status filter narrows the set to the outdated articles, or to
   * the published ones. Without it the set holds both, which is what the
   * ranking expects: an outdated article is demoted rather than hidden.
   */
  describe('a status filter', () => {
    it('narrows the set to the status that was asked for', () => {
      const { sql, parameters } = search(classified, { status: 'outdated' });

      expect(sql).toContain('a.status =');
      expect(parameters).toContain('outdated');
    });

    it('leaves both statuses in when none was asked for', () => {
      const { sql } = search();

      // The ranking demotes an outdated article by half, and an article
      // filtered out before it reaches the ranking is never demoted.
      expect(sql).not.toContain('a.status =');
      expect(sql).toContain("status IN ('published', 'outdated')");
    });
  });

  /**
   * The classification filter narrows the set to the articles handled the
   * one way the reader asked for. It cannot be `secret`: a secret article
   * is not discoverable by a search, so the rule that keeps those out of
   * the results is applied to the set whatever the filter says.
   */
  describe('a classification filter', () => {
    it('narrows the set to the classification that was asked for', () => {
      const { sql, parameters } = search(classified, { classification: 'client_internal' });

      expect(sql).toContain('a.classification =');
      expect(parameters).toContain('client_internal');
    });

    it('leaves every classification in when none was asked for', () => {
      const { sql } = search();

      expect(sql).not.toContain('a.classification =');
    });

    it('still keeps the secret articles out of the results', () => {
      const { sql } = search(classified, { classification: 'client_confidential' });

      // The filter narrows the set; it does not open it up.
      expect(sql).toContain(`("a"."classification" <> 'secret' OR "a"."created_by" = `);
    });
  });

  it('passes the ranking weights through as parameters rather than literals', () => {
    const { sql, parameters } = search();

    expect(sql).not.toContain('0.45');
    expect(parameters).toContain(0.45);
  });

  it('decays recency by a half over the half-life, not an e-fold', () => {
    const { sql } = search();

    // `exp(-ln2 * t / H)` is the half-life: at `t = H` the factor is 0.5.
    // Without the `ln2` it is `exp(-1)` (about 0.368), so the decay runs
    // faster than the half-life it is given.
    expect(sql).toContain('ln(2)');
    expect(sql).not.toMatch(/exp\(\s*-\s*extract/);
  });

  it('scores popularity as a rate of clicks, not a raw count', () => {
    const { sql } = search();

    // A raw count is unbounded: enough clicks would outweigh every other
    // term. The rate is clicks over impressions, with a floor so that one
    // impression is not treated as universal agreement.
    expect(sql).toContain('p_clicks');
    expect(sql).toContain('p_impressions');
    expect(sql).toContain('>= ?');
  });

  it('keeps outdated articles reachable so the penalty can apply to them', () => {
    const { sql } = search();

    // The penalty demotes an outdated article by half. An article filtered
    // out before it reaches the ranking is never demoted: it is simply
    // gone, and the penalty is a rule nothing enforces.
    expect(sql).toContain("status IN ('published', 'outdated')");
    expect(sql).toContain("status = 'outdated'");
  });

  it('leaves soft-deleted verdicts out of the counts', () => {
    const { sql } = search();

    // A verdict that has been deleted is not a verdict. Without the
    // filter the success rate on a result card counts rows that the
    // article page ignores, and the same fix shows two different numbers.
    expect(sql).toMatch(/FROM verifications WHERE article_id = a\.id AND deleted_at IS NULL/);
  });

  it("carries the reader's own verdict on each result", () => {
    const { sql, parameters } = search();

    // The result list is where a verdict is given, so the list has to say
    // what this reader already said about each fix. Scoped to the reader:
    // one developer's verdict is not everybody's.
    expect(sql).toContain('my_outcome');
    expect(sql).toContain('mv.created_by =');
    expect(sql).toContain('mv.deleted_at IS NULL');
    expect(parameters).toContain(READER_ID);
  });

  /**
   * The trigram arm is the one that decides whether a search costs what
   * the results cost or what the corpus costs.
   *
   * `similarity(...) > floor` is a function call, and a function call
   * cannot be served by an index. In a disjunction that stops every arm
   * of the disjunction from using its index, so the planner has to read
   * the whole article table whatever the query was. The `%` operator can
   * be served by the trigram index, so all four arms become index
   * conditions and the planner can answer with the rows that matched.
   */
  describe('the trigram arm', () => {
    it('uses the operator the trigram index can answer', () => {
      const { sql } = search();

      expect(sql).toContain('a.error_signature % p.frag');
    });

    it('does not compare the similarity by hand', () => {
      const { sql } = search();

      expect(sql).not.toContain('similarity(');
    });

    it('keeps the title arm on the same operator', () => {
      const { sql } = search();

      expect(sql).toContain('a.title % p.frag');
    });
  });

  /**
   * The excerpt is the most expensive expression in the query, and it is
   * only wanted for the articles on the page.
   */
  it('builds the excerpt for the page rather than for every match', () => {
    const { sql } = search();

    // The headline is built from the page, and the page is limited.
    expect(sql).toMatch(/page AS \([\s\S]*?LIMIT ?/);
    expect(sql).toMatch(/results AS \([\s\S]*?ts_headline\(/);
  });

  describe('the highlighted excerpt', () => {
    /**
     * The excerpt is rendered as text, and the only way that holds is if
     * no tag ever reaches the reader as a tag. The excerpt comes out of
     * `ts_headline` with the matched words wrapped in markers, and those
     * markers are what the client is told about: everything between them
     * is text.
     *
     * The markers are therefore not `<mark>`. An author who writes
     * `<mark>` into their symptom would make the boundary ambiguous, and
     * the boundary is the one thing that has to be unambiguous.
     */
    it('marks the matched words with markers an author cannot write', () => {
      const { sql, parameters } = search();

      expect(sql).not.toContain('<mark>');
      expect(sql).not.toContain('</mark>');

      // The markers travel as parameters rather than as SQL literals, so
      // the query and the splitter that reads its output cannot drift
      // apart.
      expect(parameters).toContain(
        `MaxFragments=2,MaxWords=28,MinWords=10,StartSel=${HIGHLIGHT_START},StopSel=${HIGHLIGHT_END}`,
      );
    });

    /**
     * A marker in the author's own text would be a marker the parser
     * cannot tell from the real one. They are stripped out of the text
     * before the search runs, so the only markers in the excerpt are the
     * ones the database put there.
     */
    it('strips the markers out of the text before it is highlighted', () => {
      const { sql, parameters } = search();

      expect(sql).toMatch(/replace\(replace\(/);
      expect(parameters).toContain(HIGHLIGHT_START);
    });
  });

  describe('a search with no text', () => {
    const empty: ClassifiedQuery = {
      kind: 'text',
      raw: '',
      terms: '',
      fragment: '',
      fingerprint: null,
      normalized: '',
      exceptionClass: null,
    };

    it('matches nothing when there is no filter either', () => {
      const { sql } = search(empty);

      // An empty query with no filter would otherwise be a browse of
      // every article in the knowledge base.
      expect(sql).toContain('AND FALSE');
    });

    it('matches everything the filter allows', () => {
      const { sql } = search(
        empty,
        { clientId: '11111111-1111-1111-1111-111111111111' },
      );

      // The filter does the narrowing, so the text match has to let
      // everything through. This is what makes the filter panel work
      // before anything has been typed.
      expect(sql).toContain('AND TRUE');
      expect(sql).toContain('a.client_id =');
    });

    it('matches everything the status filter allows', () => {
      const { sql } = search(empty, { status: 'outdated' });

      // Choosing "Outdated only" with nothing typed lists the outdated
      // articles, rather than matching nothing.
      expect(sql).toContain('AND TRUE');
      expect(sql).toContain('a.status =');
    });

    it('matches everything the classification filter allows', () => {
      const { sql } = search(empty, { classification: 'client_confidential' });

      // Choosing a classification with nothing typed lists the articles
      // handled that way, rather than matching nothing.
      expect(sql).toContain('AND TRUE');
      expect(sql).toContain('a.classification =');
    });
  });

  /**
   * A tag filter that was asked for is a filter.
   *
   * The slugs the reader sent are in the filters; the ids they resolved
   * to are a separate list. When the two disagree the reader asked for
   * a filter that matches nothing, and the answer has to be nothing.
   *
   * It used to be everything. The facet panel listed a tag that had been
   * deleted, the chip looked active, the slug resolved to no ids, the
   * tag condition was skipped, and the search answered with the whole
   * corpus for a query the reader had narrowed.
   */
  describe('a tag filter', () => {
    it('matches nothing when the tag resolves to nothing', () => {
      const { sql } = search(classified, { tags: 'spring-boot' }, []);

      expect(sql).toContain('AND false');
    });

    it('still filters when the tag resolves', () => {
      const { sql } = search(
        classified,
        { tags: 'spring-boot' },
        ['33333333-3333-4333-8333-333333333333'],
      );

      expect(sql).toContain('at.tag_id IN');
      expect(sql).not.toContain('AND false');
    });

    it('leaves the corpus alone when no tag was asked for', () => {
      const { sql } = search(classified, {}, []);

      expect(sql).not.toContain('AND false');
    });

    /**
     * A deleted tag is not in the facets.
     *
     * The tags and the links are deleted by a stamp, so the foreign key
     * never fires and the links survive the tag. Without these two
     * predicates a deleted tag stays on every article that carries it
     * and stays in the filter list.
     */
    it('leaves the deleted tags out of the facets', () => {
      const { sql } = search();

      expect(sql).toContain('at.deleted_at IS NULL');
      expect(sql).toContain('t.deleted_at IS NULL');
    });
  });
});
