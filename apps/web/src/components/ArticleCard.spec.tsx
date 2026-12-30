import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ArticleSummary, DataClassification } from '@iqz-kb/shared';
import { ArticleCard } from './ArticleCard';

/**
 * The result card.
 *
 * A card whose excerpt has been withheld has to say so. An empty line
 * reads as an article with no symptom recorded, and the reader goes
 * looking for a bug that is not there.
 */

function summary(
  classification: DataClassification,
  excerptRestricted: boolean,
): ArticleSummary {
  return {
    id: 'a1',
    slug: 'pool-exhausted',
    title: 'Connection pool exhausted under load',
    symptom: excerptRestricted ? '' : 'HikariCP refused new connections',
    classification,
    status: 'published',
    clientId: 'c1',
    projectId: 'p1',
    tags: [],
    versionScope: 'Spring Boot 3.2.x, Postgres 15',
    workedCount: 0,
    totalCount: 0,
    publishedAt: null,
    updatedAt: '2026-02-01T00:00:00Z',
    excerptRestricted,
  };
}

function renderCard(article: ArticleSummary) {
  return render(
    <MemoryRouter>
      <ArticleCard article={article} />
    </MemoryRouter>,
  );
}

describe('the excerpt on a result card', () => {
  it('shows the excerpt of an ordinary article', () => {
    renderCard(summary('general_knowledge', false));

    expect(screen.getByText('HikariCP refused new connections')).toBeTruthy();
  });

  it('says that the excerpt of a client-confidential article was withheld', () => {
    renderCard(summary('client_confidential', true));

    expect(screen.getByText(/Excerpt withheld/)).toBeTruthy();
    expect(screen.getByText(/client confidential/)).toBeTruthy();
    expect(screen.queryByText('HikariCP refused new connections')).toBeNull();
  });

  it('names the classification that withheld it', () => {
    renderCard(summary('secret', true));

    expect(screen.getByText(/classified as secret/)).toBeTruthy();
  });

  it('still shows the title, so the article stays findable', () => {
    renderCard(summary('client_confidential', true));

    expect(screen.getByText('Connection pool exhausted under load')).toBeTruthy();
  });

  it('reads the version scope with a dot between the parts', () => {
    renderCard(summary('general_knowledge', false));

    // The scope is stored comma separated and read with a dot: it is a
    // line of metadata set small, and a row of commas is hard to read
    // there.
    expect(screen.getByTitle('Versions this fix was verified against').textContent).toBe(
      'Spring Boot 3.2.x · Postgres 15',
    );
  });
});

/**
 * The excerpt on a card is an author's own words.
 *
 * A card shows an excerpt in two ways: a search result shows the words
 * that matched, and a browse row shows the symptom as it was written.
 * Both are the author's, and both reach the reader's browser.
 *
 * The failure this guards against is the excerpt being read as markup.
 * An author writes a tag into their symptom, and the tag becomes a tag
 * in somebody else's page: their script, running with their session.
 *
 * The excerpt is rendered as text, so the tag stays the characters it
 * was written as.
 */
describe('an excerpt that carries a tag', () => {
  const PAYLOAD = '<img src=x onerror="alert(1)">';

  it('shows it as text on a browse row, where there is no headline', () => {
    const article = summary('general_knowledge', false);
    article.symptom = `HikariCP refused connections ${PAYLOAD}`;

    const { container } = renderCard(article);

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(PAYLOAD);
  });

  it('shows it as text in a search result, where the excerpt is split', () => {
    const article = summary('general_knowledge', false);
    article.headline = [
      { text: 'HikariCP', matched: true },
      { text: ` refused connections ${PAYLOAD}`, matched: false },
    ];

    const { container } = renderCard(article);

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(PAYLOAD);
    expect(container.querySelector('b')?.textContent).toBe('HikariCP');
  });
});
