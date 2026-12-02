import { prisma } from '../../infrastructure/database/prisma.js';

export const notificationsRepository = {
  async listForUser(tenantId: string, userId: string) {
    const [items, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where: {
          tenantId,
          recipientUserId: userId,
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
        include: {
          attempts: {
            orderBy: { attemptNumber: 'desc' },
            take: 3,
          },
        },
      }),
      prisma.notification.count({
        where: {
          tenantId,
          recipientUserId: userId,
          readAt: null,
        },
      }),
    ]);

    return { items, unreadCount };
  },

  async markAsRead(tenantId: string, userId: string, notificationId: string) {
    const existing = await prisma.notification.findFirst({
      where: {
        id: notificationId,
        tenantId,
        recipientUserId: userId,
      },
    });

    if (!existing) {
      return null;
    }

    return prisma.notification.update({
      where: { id: existing.id },
      data: {
        readAt: existing.readAt ?? new Date(),
      },
    });
  },
};
