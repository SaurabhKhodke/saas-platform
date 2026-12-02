import { Router, type Router as ExpressRouter } from 'express';
import { PERMISSIONS } from '@opspulse/shared-types';
import { createDeploymentRecordSchema, platformListQuerySchema, visualizerProbeSchema } from '@opspulse/validation';
import {
  requireAuth,
  requirePermissions,
  requirePlatformScope,
} from '../../middleware/auth.js';
import { validateRequest } from '../../middleware/validate.js';
import { faultExperimentsRouter } from '../fault-experiments/fault-experiments.routes.js';
import { simulationsRouter } from '../simulations/simulations.routes.js';
import { platformAdminController } from './platform-admin.controller.js';
import { telemetryController } from './telemetry.controller.js';
import { visualizerController } from './visualizer.controller.js';

export const platformAdminRouter: ExpressRouter = Router();

platformAdminRouter.use(requireAuth, requirePlatformScope);

platformAdminRouter.get(
  '/overview',
  requirePermissions(PERMISSIONS.PLATFORM_OVERVIEW_READ),
  platformAdminController.overview,
);

platformAdminRouter.get(
  '/tenants',
  requirePermissions(PERMISSIONS.PLATFORM_TENANTS_READ),
  validateRequest({ query: platformListQuerySchema }),
  platformAdminController.tenants,
);

platformAdminRouter.get(
  '/users',
  requirePermissions(PERMISSIONS.PLATFORM_USERS_READ),
  validateRequest({ query: platformListQuerySchema }),
  platformAdminController.users,
);

platformAdminRouter.get(
  '/audit-logs',
  requirePermissions(PERMISSIONS.PLATFORM_AUDIT_READ),
  validateRequest({ query: platformListQuerySchema }),
  platformAdminController.auditLogs,
);

platformAdminRouter.use('/simulations', simulationsRouter);

platformAdminRouter.use('/fault-experiments', faultExperimentsRouter);

platformAdminRouter.get(
  '/infrastructure',
  requirePermissions(PERMISSIONS.PLATFORM_INFRASTRUCTURE_READ),
  platformAdminController.infrastructure,
);

platformAdminRouter.get(
  '/queues',
  requirePermissions(PERMISSIONS.PLATFORM_INFRASTRUCTURE_READ),
  platformAdminController.queues,
);

platformAdminRouter.post(
  '/queues/kafka/replay',
  requirePermissions(PERMISSIONS.PLATFORM_INFRASTRUCTURE_READ),
  platformAdminController.replayKafka,
);

platformAdminRouter.get(
  '/telemetry/traces',
  requirePermissions(PERMISSIONS.PLATFORM_OVERVIEW_READ),
  telemetryController.getLiveTraces,
);

platformAdminRouter.get(
  '/telemetry/stream',
  requirePermissions(PERMISSIONS.PLATFORM_OVERVIEW_READ),
  telemetryController.streamLiveTelemetry,
);

platformAdminRouter.get(
  '/analytics',
  requirePermissions(PERMISSIONS.PLATFORM_OVERVIEW_READ),
  telemetryController.getSystemAnalytics,
);

platformAdminRouter.get(
  '/deployments',
  requirePermissions(PERMISSIONS.PLATFORM_OVERVIEW_READ),
  platformAdminController.deployments,
);

platformAdminRouter.post(
  '/deployments',
  requirePermissions(PERMISSIONS.PLATFORM_TENANTS_MANAGE),
  validateRequest({ body: createDeploymentRecordSchema }),
  platformAdminController.createDeployment,
);

platformAdminRouter.get(
  '/visualizer/state',
  requirePermissions(PERMISSIONS.PLATFORM_OVERVIEW_READ),
  visualizerController.getState,
);

platformAdminRouter.get(
  '/visualizer/stream',
  requirePermissions(PERMISSIONS.PLATFORM_OVERVIEW_READ),
  visualizerController.stream,
);

platformAdminRouter.post(
  '/visualizer/probe',
  requirePermissions(PERMISSIONS.PLATFORM_TENANTS_MANAGE),
  validateRequest({ body: visualizerProbeSchema }),
  visualizerController.runProbe,
);
