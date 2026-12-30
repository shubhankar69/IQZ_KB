import type { AdminUser, AuditLogPage, ClientAccessGrant, ClientSummary } from '@iqz-kb/shared';
import { del, get, patch, post } from './request';

/**
 * The admin console.
 *
 * Roles come from the identity provider, not from this database, so the
 * console *pins* a role rather than setting one. See `AdminUser`.
 */
export const adminApi = {
  adminUsers: () => get<AdminUser[]>('/admin/users'),

  /** Every client, including the retired ones. */
  adminClients: () => get<ClientSummary[]>('/admin/clients'),

  updateUser: (
    id: string,
    payload: { role?: string | null; isActive?: boolean; displayName?: string },
  ) => patch<AdminUser>(`/admin/users/${encodeURIComponent(id)}`, payload),

  clientAccess: () => get<ClientAccessGrant[]>('/admin/client-access'),

  grantClientAccess: (userId: string, clientId: string) =>
    post<ClientAccessGrant[]>('/admin/client-access', { userId, clientId }),

  revokeClientAccess: (userId: string, clientId: string) =>
    del<ClientAccessGrant[]>('/admin/client-access', { userId, clientId }),

  auditLog: (query: {
    action?: string;
    actorId?: string;
    entityType?: string;
    limit?: number;
    offset?: number;
  } = {}) =>
    get<AuditLogPage>('/admin/audit-log', {
      action: query.action,
      actorId: query.actorId,
      entityType: query.entityType,
      limit: query.limit,
      offset: query.offset,
    }),
};
