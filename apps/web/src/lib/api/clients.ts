import type { ClientSummary, ProjectSummary } from '@iqz-kb/shared';
import { del, get, patch, post } from './request';

interface CreateClientPayload {
  slug: string;
  name: string;
  description?: string;
  isActive?: boolean;
}

interface CreateProjectPayload {
  clientId: string;
  slug: string;
  name: string;
  description?: string;
  repoUrl?: string;
  techStack?: string[];
  status?: string;
}

interface UpdateProjectPayload {
  name?: string;
  description?: string;
  repoUrl?: string;
  techStack?: string[];
  status?: string;
}

/**
 * The clients and the projects inside them.
 */
export const clientApi = {
  clients: () => get<ClientSummary[]>('/clients'),

  allProjects: () => get<ProjectSummary[]>('/clients/projects'),

  createClient: (payload: CreateClientPayload) => post<ClientSummary>('/clients', payload),

  updateClient: (id: string, payload: { name?: string; description?: string; isActive?: boolean }) =>
    patch<ClientSummary>(`/clients/${encodeURIComponent(id)}`, payload),

  createProject: (payload: CreateProjectPayload) =>
    post<ProjectSummary>('/clients/projects', payload),

  updateProject: (id: string, payload: UpdateProjectPayload) =>
    patch<ProjectSummary>(`/clients/projects/${encodeURIComponent(id)}`, payload),

  /**
   * Removes a client. Refused by the API while it still has articles: the
   * foreign key cascades, so the articles would go with it.
   */
  deleteClient: (id: string) =>
    del<{ ok: boolean; removedProjects: number }>(`/clients/${encodeURIComponent(id)}`),

  deleteProject: (id: string) =>
    del<{ ok: boolean }>(`/clients/projects/${encodeURIComponent(id)}`),
};
