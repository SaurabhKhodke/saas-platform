import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@opspulse/shared-types';
import {
  assignTicketSchema,
  createTicketCommentSchema,
  createTicketSchema,
  resolveTicketSchema,
  ticketListQuerySchema,
  updateTicketSchema,
  uuidSchema,
} from '@opspulse/validation';
import {
  requireAuth,
  requirePermissions,
  requireTenantScope,
} from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { ticketsController } from './tickets.controller.js';

export const ticketsRouter: ExpressRouter = Router();

const idParams = z.object({ id: uuidSchema });

ticketsRouter.use(requireAuth, requireTenantScope);

ticketsRouter.get(
  '/',
  requirePermissions(PERMISSIONS.TICKETS_READ),
  validateRequest({ query: ticketListQuerySchema }),
  ticketsController.list,
);

ticketsRouter.post(
  '/',
  requirePermissions(PERMISSIONS.TICKETS_CREATE),
  validateRequest({ body: createTicketSchema }),
  ticketsController.create,
);

ticketsRouter.get(
  '/:id',
  requirePermissions(PERMISSIONS.TICKETS_READ),
  validateRequest({ params: idParams }),
  ticketsController.getById,
);

ticketsRouter.patch(
  '/:id',
  requirePermissions(PERMISSIONS.TICKETS_UPDATE),
  validateRequest({ params: idParams, body: updateTicketSchema }),
  ticketsController.update,
);

ticketsRouter.post(
  '/:id/assign',
  requirePermissions(PERMISSIONS.TICKETS_ASSIGN),
  validateRequest({ params: idParams, body: assignTicketSchema }),
  ticketsController.assign,
);

ticketsRouter.post(
  '/:id/comments',
  requirePermissions(PERMISSIONS.TICKETS_READ),
  validateRequest({ params: idParams, body: createTicketCommentSchema }),
  ticketsController.addComment,
);

ticketsRouter.post(
  '/:id/resolve',
  requirePermissions(PERMISSIONS.TICKETS_RESOLVE),
  validateRequest({ params: idParams, body: resolveTicketSchema.optional().default({}) }),
  ticketsController.resolve,
);
