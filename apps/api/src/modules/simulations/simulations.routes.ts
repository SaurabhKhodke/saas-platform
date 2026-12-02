import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@opspulse/shared-types';
import {
  createSimulationSchema,
  killSwitchSchema,
  stopSimulationSchema,
  uuidSchema,
} from '@opspulse/validation';
import { requirePermissions } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { simulationsController } from './simulations.controller.js';

const runIdParamsSchema = z.object({
  id: uuidSchema,
});

export const simulationsRouter: ExpressRouter = Router();

simulationsRouter.get(
  '/config',
  requirePermissions(PERMISSIONS.PLATFORM_SIMULATIONS_READ),
  simulationsController.config,
);

simulationsRouter.get(
  '/',
  requirePermissions(PERMISSIONS.PLATFORM_SIMULATIONS_READ),
  simulationsController.list,
);

simulationsRouter.post(
  '/',
  requirePermissions(PERMISSIONS.PLATFORM_SIMULATIONS_CREATE),
  validateRequest({ body: createSimulationSchema }),
  simulationsController.start,
);

simulationsRouter.post(
  '/kill-switch',
  requirePermissions(PERMISSIONS.PLATFORM_SIMULATIONS_STOP),
  validateRequest({ body: killSwitchSchema }),
  simulationsController.killSwitch,
);

simulationsRouter.get(
  '/:id',
  requirePermissions(PERMISSIONS.PLATFORM_SIMULATIONS_READ),
  validateRequest({ params: runIdParamsSchema }),
  simulationsController.getById,
);

simulationsRouter.post(
  '/:id/stop',
  requirePermissions(PERMISSIONS.PLATFORM_SIMULATIONS_STOP),
  validateRequest({
    params: runIdParamsSchema,
    body: stopSimulationSchema.optional(),
  }),
  simulationsController.stop,
);
