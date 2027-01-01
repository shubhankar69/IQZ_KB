-- The indexes the dashboard groups by.
--
-- The dashboard reads the corpus as a set of aggregates over time: the
-- articles written this month, the searches made this week, the
-- articles read this day. Each of those groups by the moment the row
-- happened, and none of the tables it groups had an index on that
-- column, so every one of them was a scan of the whole table.
--
-- `search_queries` already had one, because the retention sweep reads
-- it by age as well. The other three did not.
--
-- The indexes are on the columns the aggregates group by and nothing
-- else. An index on a pair of columns the query does not filter by
-- would be a wider index for the same answer, and these tables are
-- written to far more often than they are read this way.

CREATE INDEX IF NOT EXISTS "articles_created_at_idx" ON "articles" ("created_at");

CREATE INDEX IF NOT EXISTS "articles_published_at_idx" ON "articles" ("published_at");

CREATE INDEX IF NOT EXISTS "verifications_created_at_idx" ON "verifications" ("created_at");

CREATE INDEX IF NOT EXISTS "article_views_created_at_idx" ON "article_views" ("created_at");
