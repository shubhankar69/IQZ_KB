import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { isUuid, plural, type ProjectSummary } from '../../shared';
import { AuditService } from '../../db/audit.service';
import { isUniqueViolation } from '../../db/postgres-errors';
import { assertPatchNotEmpty } from '../../common/patch';
import type { CreateProjectDto, UpdateProjectDto } from './projects.dto';
import type { AuthenticatedUser } from '../../common/authenticated-user';
import { ProjectRepository } from './project.repository';

/**
 * The projects inside a client.
 *
 * A project is where the work happens: a service, a pipeline, a portal.
 * It is a different thing from the client it belongs to, with its own
 * lifecycle, so it gets its own service rather than being a second half
 * of the client's.
 *
 * The service owns the policy (what may be removed, and what a project
 * with articles under it means) and the repository owns the rows.
 */
@Injectable()
export class ProjectsService {
  constructor(
    private readonly projects: ProjectRepository,
    private readonly audit: AuditService,
  ) {}

  /** The projects of one client. */
  async listForClient(user: AuthenticatedUser, clientId: string): Promise<ProjectSummary[]> {
    // As above: the id is from the URL, and a non-uuid is not found.
    if (!isUuid(clientId)) throw new NotFoundException('Client not found');

    const rows = await this.projects.listForClient(user, clientId);

    return rows.map((p) => this.toSummary(p));
  }

  /** Every project the user may see. */
  async listAll(user: AuthenticatedUser): Promise<ProjectSummary[]> {
    const rows = await this.projects.listAll(user);

    return rows.map((p) => ({
      ...this.toSummary(p),
      articleCount: Number(p.article_count ?? 0),
    }));
  }

  /**
   * One project.
   *
   * The same shape the list returns, so a caller that already understands
   * the list does not have to learn a second one.
   */
  async get(user: AuthenticatedUser, id: string): Promise<ProjectSummary> {
    // The id comes straight from the URL. A value that is not a uuid is a
    // bad request, not a database error.
    if (!isUuid(id)) throw new NotFoundException('Project not found');

    const project = await this.projects.findById(user, id);
    if (!project) throw new NotFoundException('Project not found');

    return { ...this.toSummary(project), articleCount: Number(project.article_count ?? 0) };
  }

  async create(user: AuthenticatedUser, input: CreateProjectDto): Promise<ProjectSummary> {
    let created: {
      id: string;
      client_id: string;
      slug: string;
      name: string;
      description: string;
      repo_url: string | null;
      tech_stack: string[];
      status: string;
    };

    try {
      created = await this.projects.create(user, {
        client_id: input.clientId,
        slug: input.slug,
        name: input.name,
        description: input.description ?? '',
        repo_url: input.repoUrl ?? null,
        tech_stack: input.techStack ?? [],
        status: input.status ?? 'active',
      });
    } catch (error) {
      /**
       * A slug that is already taken inside this client is the reader's
       * mistake, not a fault in the server.
       *
       * The database says so with a code rather than a sentence, and a
       * code that reaches the console is a 500 and nothing else.
       */
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          `This client already has a project with the slug "${input.slug}".`,
        );
      }

      throw error;
    }

    await this.audit.recordSafely(user.id, 'project.create', 'project', created.id, {
      slug: created.slug,
      name: created.name,
      clientId: created.client_id,
    });

    return this.toSummary(created);
  }

  /** Edit a project. */
  async update(
    user: AuthenticatedUser,
    id: string,
    patch: UpdateProjectDto,
  ): Promise<ProjectSummary> {
    const update: Parameters<ProjectRepository['update']>[2] = {};

    if (patch.name !== undefined) update.name = patch.name;
    if (patch.description !== undefined) update.description = patch.description;
    if (patch.repoUrl !== undefined) update.repo_url = patch.repoUrl;
    if (patch.techStack !== undefined) update.tech_stack = patch.techStack;
    if (patch.status !== undefined) update.status = patch.status;

    assertPatchNotEmpty(update);

    const row = await this.projects.update(user, id, update);
    if (!row) throw new NotFoundException('Project not found');

    await this.audit.recordSafely(user.id, 'project.update', 'project', id, {
      name: patch.name,
      status: patch.status,
    });

    return this.toSummary(row);
  }

  /**
   * Remove a project.
   *
   * A project that still has articles cannot be removed: the articles
   * would go with it. Archive those articles first.
   */
  async remove(user: AuthenticatedUser, id: string): Promise<{ ok: boolean }> {
    const existing = await this.projects.findName(user, id);
    if (!existing) throw new NotFoundException('Project not found');

    const articleCount = await this.projects.countArticles(user, id);

    if (articleCount > 0) {
      throw new BadRequestException(
        `This project still has ${plural(articleCount, 'article')} attached to it, ` +
          'and deleting it would take them with it. Archive those articles first.',
      );
    }

    await this.projects.remove(user, id);

    await this.audit.recordSafely(user.id, 'project.delete', 'project', id, { name: existing.name });

    return { ok: true };
  }

  private toSummary(p: {
    id: string;
    client_id: string;
    slug: string;
    name: string;
    description: string;
    repo_url: string | null;
    tech_stack: string[];
    status: string;
  }): ProjectSummary {
    return {
      id: p.id,
      clientId: p.client_id,
      slug: p.slug,
      name: p.name,
      description: p.description,
      repoUrl: p.repo_url,
      techStack: p.tech_stack ?? [],
      status: p.status,
    };
  }
}
