/**
 * The admin console's domain types.
 */

/** How the audit log is filtered. */
export interface AuditFilters {
  action?: string;
  actorId?: string;
  entityType?: string;
  limit?: number;
  offset?: number;
}
