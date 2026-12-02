import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/response.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { notificationsService } from './notifications.service.js';

export const notificationsController = {
  async list(req: Request, res: Response): Promise<void> {
    const result = await notificationsService.listMyNotifications(req.auth!);
    sendSuccess(res, 200, result.items, { unreadCount: result.unreadCount });
  },

  async markRead(req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { id: string }>;
    const updated = await notificationsService.markRead(req.auth!, params.id);
    sendSuccess(res, 200, updated);
  },
};
