import { prisma } from '../../infrastructure/database/prisma.js';

export const tenantsRepository = {
  async findMany() {
    return prisma.tenant.findMany({
      orderBy: { createdAt: 'asc' },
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
    });
  },

  async findById(tenantId: string) {
    return prisma.tenant.findUnique({
      where: { id: tenantId },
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
    });
  },
};
