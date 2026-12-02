import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@opspulse/shared-types';
import {
  createCustomerSchema,
  customerListQuerySchema,
  updateCustomerSchema,
  uuidSchema,
} from '@opspulse/validation';
import {
  requireAuth,
  requirePermissions,
  requireTenantScope,
} from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { customersController } from './customers.controller.js';

export const customersRouter: ExpressRouter = Router();

const idParams = z.object({ id: uuidSchema });

customersRouter.use(requireAuth, requireTenantScope);

customersRouter.get(
  '/',
  requirePermissions(PERMISSIONS.CUSTOMERS_READ),
  validateRequest({ query: customerListQuerySchema }),
  customersController.list,
);

customersRouter.post(
  '/',
  requirePermissions(PERMISSIONS.CUSTOMERS_CREATE),
  validateRequest({ body: createCustomerSchema }),
  customersController.create,
);

customersRouter.get(
  '/:id',
  requirePermissions(PERMISSIONS.CUSTOMERS_READ),
  validateRequest({ params: idParams }),
  customersController.getById,
);

customersRouter.get(
  '/:id/activity',
  requirePermissions(PERMISSIONS.CUSTOMERS_READ),
  validateRequest({ params: idParams }),
  customersController.getActivities,
);

customersRouter.patch(
  '/:id',
  requirePermissions(PERMISSIONS.CUSTOMERS_UPDATE),
  validateRequest({ params: idParams, body: updateCustomerSchema }),
  customersController.update,
);

customersRouter.delete(
  '/:id',
  requirePermissions(PERMISSIONS.CUSTOMERS_ARCHIVE),
  validateRequest({ params: idParams }),
  customersController.archive,
);
