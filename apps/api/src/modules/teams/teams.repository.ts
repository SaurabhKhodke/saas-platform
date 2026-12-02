import { prisma } from '../../infrastructure/database/prisma.js';

export const teamsRepository = {
  async findTenantTeams(tenantId: string) {
    const teams = await prisma.team.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
      include: {
        members: {
          include: {
            membership: {
              include: {
                user: {
                  select: {
                    id: true,
                    email: true,
                    firstName: true,
                    lastName: true,
                  },
                },
              },
            },
          },
        },
        tickets: {
          where: {
            status: { in: ['OPEN', 'IN_PROGRESS', 'PENDING', 'ESCALATED'] },
          },
          select: { id: true },
        },
      },
    });

    return teams.map((team) => ({
      id: team.id,
      name: team.name,
      description: team.description,
      activeTicketCount: team.tickets.length,
      members: team.members.map((m) => ({
        userId: m.membership.user.id,
        email: m.membership.user.email,
        firstName: m.membership.user.firstName,
        lastName: m.membership.user.lastName,
        roleInTeam: m.roleInTeam,
      })),
    }));
  },
};
