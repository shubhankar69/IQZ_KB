import { describe, expect, it, vi } from 'vitest';
import { AnalyticsService } from './analytics.service';
import type { AnalyticsRepository } from './analytics.repository';
import type { AuditService } from '../../db/audit.service';
import type { AuthenticatedUser } from '../../common/authenticated-user';

/**
 * The unmet-demand dashboard.
 *
 * It shows the search text of everybody who has used the system, because
 * the policy admits an administrator to every row. It was the one
 * privileged read in the application that left no record at all.
 */

const admin = { id: 'admin-1', role: 'admin' } as unknown as AuthenticatedUser;
const developer = { id: 'dev-1', role: 'developer' } as unknown as AuthenticatedUser;

/**
 * The rows the repository hands over.
 */
function rows() {
  return [
    {
      normalized_query: 'how do i deploy',
      search_count: 29,
      last_searched_at: new Date('2026-12-01T10:00:00Z'),
      example_raw_queries: ['how do i deploy', 'deploy'],
    },
  ];
}

function build() {
  const analytics = {
    unmetDemand: vi.fn(async () => rows()),
    coverage: vi.fn(async () => []),
    mySearches: vi.fn(async () => []),
  } as unknown as AnalyticsRepository;

  const audit = {
    record: vi.fn(async () => {}),
    recordSafely: vi.fn(async () => true),
  } as unknown as AuditService;

  return { service: new AnalyticsService(analytics, audit), analytics, audit };
}

describe('reading the unmet demand', () => {
  it('records the read when the caller is an administrator', async () => {
    const { service, audit } = build();

    await service.unmetDemand(admin, 10);

    expect(audit.recordSafely).toHaveBeenCalledTimes(1);
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe('admin-1');
    expect((audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][1]).toBe('search.read');
  });

  it('says what was read', async () => {
    const { service, audit } = build();

    await service.unmetDemand(admin, 10);

    const meta = (audit.recordSafely as ReturnType<typeof vi.fn>).mock.calls[0][4] as Record<
      string,
      unknown
    >;

    expect(meta).toMatchObject({
      route: '/api/dashboard/unmet-demand',
      limit: 10,
      rows_returned: 1,
    });
  });

  /**
   * A developer sees only their own rows, so there is nothing to record.
   */
  it('records nothing when the caller is not an administrator', async () => {
    const { service, audit } = build();

    await service.unmetDemand(developer);

    expect(audit.recordSafely).not.toHaveBeenCalled();
  });

  it('answers the question either way', async () => {
    const { service } = build();

    const demand = await service.unmetDemand(admin);

    expect(demand).toHaveLength(1);
    expect(demand[0].normalizedQuery).toBe('how do i deploy');
    expect(demand[0].searchCount).toBe(29);
  });
});
