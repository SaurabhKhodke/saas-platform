import { NotFoundError } from '../../common/errors.js';
import type { AuthContext } from '../auth/auth.types.js';
import { notificationsRepository } from './notifications.repository.js';

export const notificationsService = {
  async listMyNotifications(auth: AuthContext) {
    return notificationsRepository.listForUser(auth.tenantId!, auth.userId);
  },

  async markRead(auth: AuthContext, notificationId: string) {
    const updated = await notificationsRepository.markAsRead(
      auth.tenantId!,
      auth.userId,
      notificationId,
    );
    if (!updated) {
      throw new NotFoundError('Notification not found.');
    }
    return updated;
  },
};
