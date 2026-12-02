import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@opspulse/shared-types';
import { uuidSchema } from '@opspulse/validation';
import {
  requireAuth,
  requirePermissions,
  requireTenantScope,
} from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { notificationsController } from './notifications.controller.js';

export const notificationsRouter: ExpressRouter = Router();

notificationsRouter.use(requireAuth, requireTenantScope);

notificationsRouter.get(
  '/',
  requirePermissions(PERMISSIONS.TENANT_READ),
  notificationsController.list,
);

notificationsRouter.post(
  '/:id/read',
  requirePermissions(PERMISSIONS.TENANT_READ),
  validateRequest({ params: z.object({ id: uuidSchema }) }),
  notificationsController.markRead,
);
