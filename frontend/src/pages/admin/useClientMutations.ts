import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { queryKeys } from '../../lib/query-keys';

/**
 * The mutations of the clients tab.
 *
 * Every one of them changes more than one list: creating a client
 * changes the filter list and the admin list; creating a project changes
 * the project list and the article counts shown against its client. The
 * keys each mutation touches are written down here, once, rather than at
 * each call site: that is how a project created in the console eventually
 * failed to appear in the editor's project picker.
 */
export function useClientMutations() {
  const queryClient = useQueryClient();

  const createClient = useMutation({
    mutationFn: api.createClient,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminClients() });
    },
  });

  const updateClient = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: { name?: string; description?: string; isActive?: boolean };
    }) => api.updateClient(id, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminClients() });
    },
  });

  const deleteClient = useMutation({
    mutationFn: api.deleteClient,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminClients() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
    },
  });

  const createProject = useMutation({
    mutationFn: api.createProject,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminClients() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients() });
    },
  });

  const updateProject = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: {
        name?: string;
        description?: string;
        repoUrl?: string;
        techStack?: string[];
        status?: string;
      };
    }) => api.updateProject(id, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminClients() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients() });
    },
  });

  const deleteProject = useMutation({
    mutationFn: api.deleteProject,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.projects() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminClients() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients() });
    },
  });

  return {
    createClient,
    updateClient,
    deleteClient,
    createProject,
    updateProject,
    deleteProject,
  };
}
