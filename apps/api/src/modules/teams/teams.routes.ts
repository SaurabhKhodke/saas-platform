import { Router, type Router as ExpressRouter } from 'express';
import { PERMISSIONS } from '@opspulse/shared-types';
import {
  requireAuth,
  requirePermissions,
  requireTenantScope,
} from '../../middleware/auth.js';
import { teamsController } from './teams.controller.js';

export const teamsRouter: ExpressRouter = Router();

teamsRouter.use(requireAuth, requireTenantScope);

teamsRouter.get(
  '/',
  requirePermissions(PERMISSIONS.TEAMS_READ),
  teamsController.list,
);
