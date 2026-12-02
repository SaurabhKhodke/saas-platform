import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { uuidSchema } from '@opspulse/validation';
import { requireAuth } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { tenantsController } from './tenants.controller.js';

export const tenantsRouter: ExpressRouter = Router();

tenantsRouter.use(requireAuth);

tenantsRouter.get('/', tenantsController.list);
tenantsRouter.get(
  '/:tenantId',
  validateRequest({ params: z.object({ tenantId: uuidSchema }) }),
  tenantsController.getById,
);
