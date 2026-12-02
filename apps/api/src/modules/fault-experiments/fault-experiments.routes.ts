import { Router, type Router as ExpressRouter } from 'express';
import { z } from 'zod';
import { PERMISSIONS } from '@opspulse/shared-types';
import {
  faultExperimentKeyParamSchema,
  faultKillSwitchSchema,
  startFaultExperimentSchema,
  stopFaultExperimentSchema,
  uuidSchema,
} from '@opspulse/validation';
import { requirePermissions } from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { faultExperimentsController } from './fault-experiments.controller.js';

const runIdParamsSchema = z.object({
  runId: uuidSchema,
});

export const faultExperimentsRouter: ExpressRouter = Router();

faultExperimentsRouter.use(requirePermissions(PERMISSIONS.PLATFORM_FAULTS_EXECUTE));

faultExperimentsRouter.get('/catalog', faultExperimentsController.catalog);

faultExperimentsRouter.get('/runs', faultExperimentsController.listRuns);

faultExperimentsRouter.get(
  '/runs/:runId',
  validateRequest({ params: runIdParamsSchema }),
  faultExperimentsController.getRunById,
);

faultExperimentsRouter.post(
  '/runs/:runId/verify',
  validateRequest({ params: runIdParamsSchema }),
  faultExperimentsController.verify,
);

faultExperimentsRouter.post(
  '/kill-switch',
  validateRequest({ body: faultKillSwitchSchema }),
  faultExperimentsController.killSwitch,
);

faultExperimentsRouter.post(
  '/:experimentId/start',
  validateRequest({
    params: faultExperimentKeyParamSchema,
    body: startFaultExperimentSchema.optional(),
  }),
  faultExperimentsController.start,
);

faultExperimentsRouter.post(
  '/:runId/stop',
  validateRequest({
    params: runIdParamsSchema,
    body: stopFaultExperimentSchema.optional(),
  }),
  faultExperimentsController.stop,
);
