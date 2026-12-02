import { prisma } from '../../infrastructure/database/prisma.js';

export const usersRepository = {
  async findTenantUsers(tenantId: string) {
    const memberships = await prisma.membership.findMany({
      where: {
        tenantId,
      },
      orderBy: [{ createdAt: 'asc' }],
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            status: true,
            lastLoginAt: true,
            createdAt: true,
          },
        },
        membershipRoles: {
          include: {
            role: {
              select: {
                code: true,
                name: true,
              },
            },
          },
        },
        teamMembers: {
          include: {
            team: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });

    return memberships.map((m) => ({
      id: m.user.id,
      membershipId: m.id,
      email: m.user.email,
      firstName: m.user.firstName,
      lastName: m.user.lastName,
      userStatus: m.user.status,
      membershipStatus: m.status,
      roles: m.membershipRoles.map((mr) => mr.role.code),
      teams: m.teamMembers.map((tm) => ({
        id: tm.team.id,
        name: tm.team.name,
        roleInTeam: tm.roleInTeam,
      })),
      lastLoginAt: m.user.lastLoginAt,
      joinedAt: m.joinedAt,
    }));
  },
};
