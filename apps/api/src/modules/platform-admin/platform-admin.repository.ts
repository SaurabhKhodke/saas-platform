import type { Prisma } from '@prisma/client';
import type { PlatformListQuery } from '@opspulse/validation';
import { getPaginationOffset } from '../../common/pagination.js';
import { prisma } from '../../infrastructure/database/prisma.js';

export const platformAdminRepository = {
  async getOverview() {
    const [
      totalTenants,
      activeTenants,
      totalUsers,
      totalCustomers,
      totalTickets,
      tenants,
      ticketStatusGroups,
      ticketPriorityGroups,
      recentAudits,
      simulationCount,
    ] = await Promise.all([
      prisma.tenant.count(),
      prisma.tenant.count({ where: { status: 'ACTIVE' } }),
      prisma.user.count(),
      prisma.customer.count(),
      prisma.ticket.count(),
      prisma.tenant.findMany({
        orderBy: { name: 'asc' },
        include: {
          _count: {
            select: {
              memberships: true,
              customers: true,
              tickets: true,
              teams: true,
            },
          },
        },
      }),
      prisma.ticket.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      prisma.ticket.groupBy({
        by: ['priority'],
        _count: { _all: true },
      }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 15,
        include: {
          tenant: { select: { id: true, name: true, slug: true } },
          actorUser: { select: { id: true, email: true, firstName: true, lastName: true } },
        },
      }),
      prisma.simulationRun.count(),
    ]);

    return {
      kpis: {
        totalTenants,
        activeTenants,
        totalUsers,
        totalCustomers,
        totalTickets,
        historicalSimulations: simulationCount,
      },
      tenantDistribution: tenants.map((t) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        plan: t.plan,
        status: t.status,
        users: t._count.memberships,
        customers: t._count.customers,
        tickets: t._count.tickets,
        teams: t._count.teams,
      })),
      ticketDistribution: {
        byStatus: ticketStatusGroups.map((g) => ({
          status: g.status,
          count: g._count._all,
        })),
        byPriority: ticketPriorityGroups.map((g) => ({
          priority: g.priority,
          count: g._count._all,
        })),
      },
      recentActivity: recentAudits,
    };
  },

  async listTenants(query: PlatformListQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.pageSize);
    const where: Prisma.TenantWhereInput = query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { slug: { contains: query.search, mode: 'insensitive' } },
            { domain: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {};

    const [rows, total] = await Promise.all([
      prisma.tenant.findMany({
        where,
        orderBy: { createdAt: query.sortOrder },
        skip,
        take,
        include: {
          _count: {
            select: {
              memberships: true,
              customers: true,
              tickets: true,
              teams: true,
            },
          },
        },
      }),
      prisma.tenant.count({ where }),
    ]);

    return { items: rows, total };
  },

  async listUsers(query: PlatformListQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.pageSize);
    const where: Prisma.UserWhereInput = query.search
      ? {
          OR: [
            { email: { contains: query.search, mode: 'insensitive' } },
            { firstName: { contains: query.search, mode: 'insensitive' } },
            { lastName: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {};

    const [rows, total] = await Promise.all([
      prisma.user.findMany({
        where,
        orderBy: { createdAt: query.sortOrder },
        skip,
        take,
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          status: true,
          lastLoginAt: true,
          createdAt: true,
          platformRole: {
            select: {
              code: true,
              name: true,
            },
          },
          memberships: {
            select: {
              id: true,
              status: true,
              tenant: {
                select: {
                  id: true,
                  name: true,
                  slug: true,
                },
              },
              membershipRoles: {
                select: {
                  role: {
                    select: {
                      code: true,
                      name: true,
                    },
                  },
                },
              },
            },
          },
        },
      }),
      prisma.user.count({ where }),
    ]);

    return { items: rows, total };
  },

  async listAuditLogs(query: PlatformListQuery) {
    const { skip, take } = getPaginationOffset(query.page, query.pageSize);
    const where: Prisma.AuditLogWhereInput = query.search
      ? {
          OR: [
            { action: { contains: query.search, mode: 'insensitive' } },
            { resourceType: { contains: query.search, mode: 'insensitive' } },
            { summary: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {};

    const [rows, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take,
        include: {
          tenant: { select: { id: true, name: true, slug: true } },
          actorUser: { select: { id: true, email: true, firstName: true, lastName: true } },
        },
      }),
      prisma.auditLog.count({ where }),
    ]);

    return { items: rows, total };
  },

  async getOutboxOverview() {
    const [statusGroups, recentEvents, projections] = await Promise.all([
      prisma.outboxEvent.groupBy({
        by: ['status'],
        _count: { _all: true },
      }),
      prisma.outboxEvent.findMany({
        orderBy: { occurredAt: 'desc' },
        take: 15,
        select: {
          id: true,
          tenantId: true,
          aggregateType: true,
          aggregateId: true,
          eventType: true,
          status: true,
          destinationStates: true,
          retryCount: true,
          lastError: true,
          occurredAt: true,
          publishedAt: true,
        },
      }),
      prisma.analyticsEventProjection.findMany({
        orderBy: [{ eventCount: 'desc' }],
        take: 25,
        include: {
          tenant: {
            select: { name: true, slug: true },
          },
        },
      }),
    ]);

    const counts = { pending: 0, published: 0, failed: 0 };
    for (const g of statusGroups) {
      if (g.status === 'PENDING') counts.pending = g._count._all;
      if (g.status === 'PUBLISHED') counts.published = g._count._all;
      if (g.status === 'FAILED') counts.failed = g._count._all;
    }

    return {
      counts,
      recentEvents,
      projections,
    };
  },

  async recordReplayAudit(params: {
    actorUserId: string;
    replayedEvents: number;
    projectionRows: number;
    requestId?: string;
  }) {
    return prisma.auditLog.create({
      data: {
        tenantId: null,
        actorUserId: params.actorUserId,
        actorType: 'PLATFORM_ADMIN',
        action: 'platform.kafka.projection_replayed',
        resourceType: 'analytics_event_projection',
        summary: `Replayed ${params.replayedEvents} Kafka events into ${params.projectionRows} disposable projection rows`,
        metadata: {
          replayedEvents: params.replayedEvents,
          projectionRows: params.projectionRows,
        },
        requestId: params.requestId ?? null,
      },
    });
  },

  async listDeployments(limit = 30) {
    return prisma.deploymentRecord.findMany({
      orderBy: [{ deployedAt: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });
  },

  async createDeploymentRecord(params: {
    environment: string;
    commitSha: string;
    imageRegistry: string;
    imageTag: string;
    imageDigest: string | null;
    status: 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'ROLLED_BACK';
    deployedBy: string;
    rollbackFromId: string | null;
    smokeTestPassed: boolean;
    notes: string | null;
    healthSummary: Record<string, unknown>;
    actorUserId: string;
    requestId?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      const record = await tx.deploymentRecord.create({
        data: {
          environment: params.environment,
          commitSha: params.commitSha,
          imageRegistry: params.imageRegistry,
          imageTag: params.imageTag,
          imageDigest: params.imageDigest,
          status: params.status,
          deployedBy: params.deployedBy,
          rollbackFromId: params.rollbackFromId,
          smokeTestPassed: params.smokeTestPassed,
          notes: params.notes,
          healthSummary: params.healthSummary as Prisma.InputJsonValue,
          isSeededBaseline: false,
        },
      });

      await tx.auditLog.create({
        data: {
          tenantId: null,
          actorUserId: params.actorUserId,
          actorType: 'PLATFORM_ADMIN',
          action:
            params.status === 'ROLLED_BACK'
              ? 'platform.deployment_rolled_back'
              : 'platform.deployment_recorded',
          resourceType: 'deployment_record',
          resourceId: record.id,
          summary: `Recorded ${params.status} deployment for ${params.environment} (${params.imageTag}, commit=${params.commitSha.slice(0, 12)})`,
          metadata: {
            environment: params.environment,
            commitSha: params.commitSha,
            imageTag: params.imageTag,
            imageDigest: params.imageDigest,
            smokeTestPassed: params.smokeTestPassed,
          } as Prisma.InputJsonValue,
          requestId: params.requestId ?? null,
        },
      });

      return record;
    });
  },
};
