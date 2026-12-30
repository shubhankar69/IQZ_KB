import { describe, expect, it } from 'vitest';
import { BrowseService } from './browse.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The browse tree.
 *
 * The rule under test is the shape of it: a client holds its projects,
 * a project holds its articles, and the articles that belong to no
 * client at all are a group of their own. The counts are the articles in
 * the knowledge base (published and outdated) and not every article that
 * happens to name the client.
 */

const user: AuthenticatedUser = {
  id: 'u1',
  keycloakSub: 'sub-1',
  email: 'dev@iqz.test',
  displayName: 'Dev User',
  role: 'developer',
  clientIds: [],
};

const CLIENT = { id: 'c1', slug: 'acme', name: 'Acme', description: 'Acme Corp' };
const PROJECT = { id: 'p1', client_id: 'c1', name: 'Core' };

function build(
  tree: {
    clients?: Array<{ id: string; slug: string; name: string; description: string }>;
    projects?: Array<{ id: string; client_id: string; name: string }>;
    counts?: Array<{ client_id: string | null; project_id: string | null; n: number }>;
  } = {},
) {
  const rows = {
    clients: tree.clients ?? [CLIENT],
    projects: tree.projects ?? [PROJECT],
    counts: tree.counts ?? [],
  };

  const repository = { tree: async () => rows };
  const tags = { forArticles: async () => new Map() };
  const counts = { forArticles: async () => new Map() };

  const service = new BrowseService(repository as never, tags as never, counts as never);

  return { service, rows };
}

describe('the browse tree', () => {
  it('puts a project under the client that owns it', async () => {
    const { service } = build({
      counts: [{ client_id: 'c1', project_id: 'p1', n: 12 }],
    });

    const tree = await service.tree(user);

    expect(tree.clients).toHaveLength(1);
    expect(tree.clients[0].groups).toEqual([
      { projectId: 'p1', name: 'Core', articleCount: 12 },
    ]);
    expect(tree.clients[0].articleCount).toBe(12);
  });

  it('keeps the client-wide articles in a group of their own', async () => {
    const { service } = build({
      counts: [
        { client_id: 'c1', project_id: null, n: 3 },
        { client_id: 'c1', project_id: 'p1', n: 12 },
      ],
    });

    const tree = await service.tree(user);

    expect(tree.clients[0].groups).toEqual([
      { projectId: null, name: 'Client-wide', articleCount: 3 },
      { projectId: 'p1', name: 'Core', articleCount: 12 },
    ]);
    expect(tree.clients[0].articleCount).toBe(15);
  });

  it('counts the articles that belong to no client', async () => {
    const { service } = build({
      counts: [{ client_id: null, project_id: null, n: 258 }],
    });

    const tree = await service.tree(user);

    expect(tree.crossClient.articleCount).toBe(258);
  });

  it('leaves out the groups that hold nothing', async () => {
    const { service } = build({
      projects: [
        { id: 'p1', client_id: 'c1', name: 'Core' },
        { id: 'p2', client_id: 'c1', name: 'Empty' },
      ],
      counts: [{ client_id: 'c1', project_id: 'p1', n: 4 }],
    });

    const tree = await service.tree(user);

    expect(tree.clients[0].groups.map((group) => group.name)).toEqual(['Core']);
  });

  it('leaves out the projects of another client', async () => {
    const { service } = build({
      projects: [
        { id: 'p1', client_id: 'c1', name: 'Core' },
        { id: 'p9', client_id: 'other', name: 'Theirs' },
      ],
      counts: [{ client_id: 'c1', project_id: 'p1', n: 4 }],
    });

    const tree = await service.tree(user);

    expect(tree.clients[0].groups.map((group) => group.name)).toEqual(['Core']);
  });
});
