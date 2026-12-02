import { Router, type Router as ExpressRouter } from 'express';
import { PERMISSIONS } from '@opspulse/shared-types';
import {
  requireAuth,
  requirePermissions,
  requireTenantScope,
} from '../../middleware/auth.js';
import { usersController } from './users.controller.js';

export const usersRouter: ExpressRouter = Router();

usersRouter.use(requireAuth);

usersRouter.get('/me', usersController.me);
usersRouter.get(
  '/',
  requireTenantScope,
  requirePermissions(PERMISSIONS.TENANT_USERS_READ),
  usersController.list,
);
