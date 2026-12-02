import { Router, type Router as ExpressRouter } from 'express';
import { PERMISSIONS } from '@opspulse/shared-types';
import {
  requireAuth,
  requirePermissions,
  requireTenantScope,
} from '../../middleware/auth.js';
import { analyticsController } from './analytics.controller.js';

export const analyticsRouter: ExpressRouter = Router();

analyticsRouter.use(requireAuth, requireTenantScope);

analyticsRouter.get(
  '/dashboard',
  requirePermissions(PERMISSIONS.TICKETS_READ),
  analyticsController.dashboard,
);
