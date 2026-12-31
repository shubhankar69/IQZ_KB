import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isUuid, plural, type ClientSummary } from '../../shared';
import { AuditService } from '../../db/audit.service';
import { isUniqueViolation } from '../../db/postgres-errors';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { assertPatchNotEmpty } from '../../common/patch';
import type { CreateClientDto, UpdateClientDto } from './clients.dto';
import { ClientRepository } from './client.repository';
import { ProjectRepository } from './project.repository';

/**
 * The clients.
 *
 * A client is the customer organisation. The work inside it is organised
 * into projects, which have their own service. This one is about the
 * clients themselves: what they are called, whether they are still in
 * circulation, and what happens to them when they leave.
 *
 * The service owns the policy (who may delete a client, and what a client
 * with articles under it means) and the repository owns the rows.
 */
@Injectable()
export class ClientsService {
  constructor(
    private readonly clients: ClientRepository,
    private readonly projects: ProjectRepository,
    private readonly audit: AuditService,
  ) {}

  /**
   * Clients the user may see. Admins and editors see all; everyone else
   * sees only the clients they have been granted. The rule is the
   * repository's: it carries the read rules of the reader, so this method
   * has no filter of its own to get wrong.
   */
  async listForUser(user: AuthenticatedUser): Promise<ClientSummary[]> {
    return this.list(user, { includeRetired: false });
  }

  /**
   * Every client, including the retired ones.
   *
   * The ordinary list only returns active clients, which is right for the
   * filters but wrong for the admin console: a retired client has to stay
   * visible there, or it cannot be restored.
   */
  async listAllForAdmin(user: AuthenticatedUser): Promise<ClientSummary[]> {
    return this.list(user, { includeRetired: true });
  }

  /**
   * The one client query.
   *
   * The two lists differ by exactly one predicate, and having them as two
   * methods meant two copies of the counts and the mapping, which is how
   * the admin console's article count drifted from the ordinary one.
   */
  private async list(
    user: AuthenticatedUser,
    options: { includeRetired: boolean },
  ): Promise<ClientSummary[]> {
    const rows = await this.clients.list(user, options);

    return rows.map((row) => this.toSummary(row, row.project_count, row.article_count));
  }

  /**
   * One client.
   *
   * The same shape the list returns, so a caller that already understands
   * the list does not have to learn a second one.
   */
  async get(user: AuthenticatedUser, id: string): Promise<ClientSummary> {
    // The id comes straight from the URL. A value that is not a uuid is a
    // bad request, not a database error: comparing a uuid column against
    // "projects" would fail inside Postgres.
    if (!isUuid(id)) throw new NotFoundException('Client not found');

    const client = await this.clients.findById(user, id);
    if (!client) throw new NotFoundException('Client not found');

    return this.toSummary(client, client.project_count, client.article_count);
  }

  async create(user: AuthenticatedUser, input: CreateClientDto): Promise<ClientSummary> {
    let created: {
      id: string;
      slug: string;
      name: string;
      description: string;
      is_active: boolean;
    };

    try {
      created = await this.clients.create(user, {
        slug: input.slug,
        name: input.name,
        description: input.description ?? '',
        is_active: input.isActive ?? true,
      });
    } catch (error) {
      /**
       * A slug that is already taken is the reader's mistake, not a
       * fault in the server.
       *
       * The slug is the join between a client and a Keycloak group, so
       * two clients cannot have the same one. The database says so with
       * a code rather than a sentence, and a code that reaches the
       * console is a 500 and nothing else. Saying it as a conflict lets
       * the console show the reader what to change.
       *
       * The check is here rather than before the insert because a
       * removed client still holds its slug: the unique index outlives
       * the row being hidden.
       */
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          `There is already a client with the slug "${input.slug}". ` +
            'The slug is the join between a client and a Keycloak group, so it has to be its own.',
        );
      }

      throw error;
    }

    await this.audit.recordSafely(user.id, 'client.create', 'client', created.id, {
      slug: created.slug,
      name: created.name,
    });

    return this.toSummary(created);
  }

  /**
   * Rename a client, or retire it.
   *
   * The slug is deliberately not editable: it is the join between a
   * Keycloak group and a client, and changing it would silently revoke
   * everybody's access.
   */
  async update(
    user: AuthenticatedUser,
    id: string,
    patch: UpdateClientDto,
  ): Promise<ClientSummary> {
    const update: Parameters<ClientRepository['update']>[2] = {};

    if (patch.name !== undefined) update.name = patch.name;
    if (patch.description !== undefined) update.description = patch.description;
    if (patch.isActive !== undefined) update.is_active = patch.isActive;

    assertPatchNotEmpty(update);

    const row = await this.clients.update(user, id, update);
    if (!row) throw new NotFoundException('Client not found');

    await this.audit.recordSafely(user.id, 'client.update', 'client', id, {
      name: patch.name,
      isActive: patch.isActive,
    });

    return this.toSummary(row);
  }

  /**
   * Remove a client.
   *
   * A client with articles under it is retired rather than deleted: the
   * articles reach it either directly or through one of its projects, and
   * the cascade would take every one of them with it, silently, and
   * irrecoverably.
   */
  async remove(
    user: AuthenticatedUser,
    id: string,
  ): Promise<{ ok: boolean; removedProjects: number }> {
    const existing = await this.clients.findName(user, id);
    if (!existing) throw new NotFoundException('Client not found');

    const [articleCount, projectCount] = await Promise.all([
      this.clients.countArticles(user, id),
      this.clients.countProjects(user, id),
    ]);

    if (articleCount > 0) {
      throw new BadRequestException(
        `This client still has ${plural(articleCount, 'article')} attached to it, ` +
          'and deleting it would take them with it. Retire it instead: it stops appearing in the ' +
          'filters but keeps everything intact.',
      );
    }

    /**
     * The projects go with the client.
     *
     * A project is part of what a client *is*, so a client that goes
     * takes its projects with it. Each is stamped and hidden rather than
     * removed, so the deletion is on the record.
     *
     * The access grants for the client are left where they are. The
     * client is hidden, so they grant nothing that anybody can see, and
     * if the client is ever restored, its grants come back with it, which
     * is the right answer.
     */
    await this.projects.removeAllForClient(user, id);
    await this.clients.remove(user, id);

    await this.audit.recordSafely(user.id, 'client.delete', 'client', id, {
      name: existing.name,
      removedProjects: projectCount,
    });

    return { ok: true, removedProjects: projectCount };
  }

  /**
   * The client, if the caller may see it.
   *
   * A client the caller may not see is not found, rather than refused:
   * the answer says nothing about whether it exists, which is the same
   * answer the list of clients gives.
   */
  async requireClient(user: AuthenticatedUser, clientId: string): Promise<void> {
    // A value that is not a uuid is not a client. Compared against a
    // `uuid` column it would fail inside Postgres, which is a 500 rather
    // than the 404 that says what was wrong.
    if (!isUuid(clientId)) throw new NotFoundException('Client not found');

    if (!(await this.clients.exists(user, clientId))) {
      throw new NotFoundException('Client not found');
    }
  }

  private toSummary(
    row: {
      id: string;
      slug: string;
      name: string;
      description: string;
      is_active: boolean;
    },
    projectCount?: string | number | bigint | null,
    articleCount?: string | number | bigint | null,
  ): ClientSummary {
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      description: row.description,
      isActive: row.is_active,
      projectCount: Number(projectCount ?? 0),
      articleCount: Number(articleCount ?? 0),
    };
  }
}
