import { useQuery } from '@tanstack/react-query';
import type { ClientSummary, ProjectSummary } from '../../shared';
import { api } from '../api';
import { queryKeys } from '../query-keys';

/**
 * The clients the user may filter by.
 *
 * The list changes rarely (a client is created and retired, not added
 * every day), so it is cached for longer than a typical query.
 *
 * `enabled` is for the callers that do not want it: the admin console
 * reads the administrator's list instead, and asking for both would be
 * two requests for one console.
 */
export function useClients(enabled = true) {
  return useQuery({
    queryKey: queryKeys.clients(),
    queryFn: () => api.clients(),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Every project.
 *
 * One cache entry for all of them, whichever client they belong to. The
 * API returns the whole list and the callers filter it, so caching by
 * client would mean several copies of the same data to keep in step.
 */
export function useProjects(enabled = true) {
  return useQuery({
    queryKey: queryKeys.projects(),
    queryFn: () => api.allProjects(),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * The tag taxonomy.
 */
export function useTags() {
  return useQuery({
    queryKey: queryKeys.tags(),
    queryFn: () => api.tags(),
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * The projects of one client, from a list that is already loaded.
 *
 * A helper rather than a query: the whole list is cached, and filtering
 * it is cheaper than asking for it again.
 */
export function projectsForClient(
  projects: ProjectSummary[] | undefined,
  clientId: string | null,
): ProjectSummary[] {
  if (!clientId) return [];
  return (projects ?? []).filter((project) => project.clientId === clientId);
}

/**
 * The display name of a client, from the loaded list.
 */
export function clientName(
  clients: ClientSummary[] | undefined,
  clientId: string | null,
): string | undefined {
  if (!clientId) return undefined;
  return (clients ?? []).find((client) => client.id === clientId)?.name;
}

/**
 * The display name of a project, from the loaded list.
 */
export function projectName(
  projects: ProjectSummary[] | undefined,
  projectId: string | null,
): string | undefined {
  if (!projectId) return undefined;
  return (projects ?? []).find((project) => project.id === projectId)?.name;
}
