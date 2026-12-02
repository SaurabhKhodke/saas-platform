import { prisma } from '../../infrastructure/database/prisma.js';

export const analyticsRepository = {
  async getTenantDashboard(tenantId: string, restrictedCustomerId?: string | null) {
    const ticketScope = restrictedCustomerId
      ? { tenantId, customerId: restrictedCustomerId }
      : { tenantId };

    const [
      totalCustomers,
      totalTickets,
      statusGroups,
      priorityGroups,
      highPriorityActiveCount,
      recentEvents,
      teams,
    ] = await Promise.all([
      restrictedCustomerId
        ? Promise.resolve(1)
        : prisma.customer.count({
            where: { tenantId, status: { not: 'ARCHIVED' } },
          }),
      prisma.ticket.count({ where: ticketScope }),
      prisma.ticket.groupBy({
        by: ['status'],
        where: ticketScope,
        _count: { _all: true },
      }),
      prisma.ticket.groupBy({
        by: ['priority'],
        where: ticketScope,
        _count: { _all: true },
      }),
      prisma.ticket.count({
        where: {
          ...ticketScope,
          priority: { in: ['HIGH', 'URGENT'] },
          status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING', 'ESCALATED'] },
        },
      }),
      prisma.ticketEvent.findMany({
        where: restrictedCustomerId
          ? { tenantId, ticket: { customerId: restrictedCustomerId } }
          : { tenantId },
        orderBy: { occurredAt: 'desc' },
        take: 12,
        include: {
          ticket: {
            select: {
              id: true,
              ticketNumber: true,
              subject: true,
              status: true,
              priority: true,
            },
          },
          actorUser: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
            },
          },
        },
      }),
      restrictedCustomerId
        ? Promise.resolve([])
        : prisma.team.findMany({
            where: { tenantId },
            orderBy: { name: 'asc' },
            include: {
              _count: {
                select: {
                  members: true,
                },
              },
              tickets: {
                select: {
                  status: true,
                  priority: true,
                },
              },
            },
          }),
    ]);

    const byStatus: Record<string, number> = {
      OPEN: 0,
      IN_PROGRESS: 0,
      PENDING: 0,
      ESCALATED: 0,
      RESOLVED: 0,
      CLOSED: 0,
    };
    for (const g of statusGroups) {
      byStatus[g.status] = g._count._all;
    }

    const byPriority: Record<string, number> = {
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      URGENT: 0,
    };
    for (const g of priorityGroups) {
      byPriority[g.priority] = g._count._all;
    }

    const openTickets =
      (byStatus.OPEN ?? 0) +
      (byStatus.IN_PROGRESS ?? 0) +
      (byStatus.PENDING ?? 0) +
      (byStatus.ESCALATED ?? 0);
    const resolvedTickets = (byStatus.RESOLVED ?? 0) + (byStatus.CLOSED ?? 0);

    const teamWorkload = teams.map((team) => {
      const openCount = team.tickets.filter((t) =>
        ['OPEN', 'IN_PROGRESS', 'PENDING', 'ESCALATED'].includes(t.status),
      ).length;
      const resolvedCount = team.tickets.filter((t) =>
        ['RESOLVED', 'CLOSED'].includes(t.status),
      ).length;
      const urgentOrHighCount = team.tickets.filter(
        (t) =>
          ['HIGH', 'URGENT'].includes(t.priority) &&
          ['OPEN', 'IN_PROGRESS', 'PENDING', 'ESCALATED'].includes(t.status),
      ).length;

      return {
        teamId: team.id,
        teamName: team.name,
        memberCount: team._count.members,
        openTickets: openCount,
        resolvedTickets: resolvedCount,
        highPriorityOpen: urgentOrHighCount,
        totalTickets: team.tickets.length,
      };
    });

    return {
      kpis: {
        totalCustomers,
        totalTickets,
        openTickets,
        resolvedTickets,
        highPriorityTickets: highPriorityActiveCount,
      },
      ticketsByStatus: Object.entries(byStatus).map(([status, count]) => ({
        status,
        count,
      })),
      ticketsByPriority: Object.entries(byPriority).map(([priority, count]) => ({
        priority,
        count,
      })),
      teamWorkload,
      recentActivity: recentEvents.map((evt) => ({
        id: evt.id,
        eventType: evt.eventType,
        occurredAt: evt.occurredAt,
        ticket: evt.ticket,
        actor: evt.actorUser,
      })),
    };
  },
};
