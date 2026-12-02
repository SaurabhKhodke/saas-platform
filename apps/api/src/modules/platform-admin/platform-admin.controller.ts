import type { Request, Response } from 'express';
import type { CreateDeploymentRecordInput, PlatformListQuery } from '@opspulse/validation';
import { sendSuccess } from '../../common/response.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { platformAdminService } from './platform-admin.service.js';

export const platformAdminController = {
  async overview(_req: Request, res: Response): Promise<void> {
    const overview = await platformAdminService.getOverview();
    sendSuccess(res, 200, overview);
  },

  async tenants(_req: Request, res: Response): Promise<void> {
    const { query } = res.locals.validated as ValidatedData<unknown, PlatformListQuery>;
    const result = await platformAdminService.listTenants(query);
    sendSuccess(res, 200, result.items, { pagination: result.pagination });
  },

  async users(_req: Request, res: Response): Promise<void> {
    const { query } = res.locals.validated as ValidatedData<unknown, PlatformListQuery>;
    const result = await platformAdminService.listUsers(query);
    sendSuccess(res, 200, result.items, { pagination: result.pagination });
  },

  async auditLogs(_req: Request, res: Response): Promise<void> {
    const { query } = res.locals.validated as ValidatedData<unknown, PlatformListQuery>;
    const result = await platformAdminService.listAuditLogs(query);
    sendSuccess(res, 200, result.items, { pagination: result.pagination });
  },

  async infrastructure(_req: Request, res: Response): Promise<void> {
    const data = await platformAdminService.getInfrastructureStatus();
    sendSuccess(res, 200, data);
  },

  async queues(_req: Request, res: Response): Promise<void> {
    const data = await platformAdminService.getQueueExplorer();
    sendSuccess(res, 200, data);
  },

  async replayKafka(req: Request, res: Response): Promise<void> {
    const requestId = res.locals.requestId as string | undefined;
    const data = await platformAdminService.replayKafkaProjection(
      req.auth!.userId,
      requestId,
    );
    sendSuccess(res, 200, data);
  },

  async deployments(_req: Request, res: Response): Promise<void> {
    const data = await platformAdminService.getDeploymentsStatus();
    sendSuccess(res, 200, data);
  },

  async createDeployment(req: Request, res: Response): Promise<void> {
    const { body } = res.locals.validated as ValidatedData<CreateDeploymentRecordInput>;
    const requestId = res.locals.requestId as string | undefined;
    const created = await platformAdminService.recordDeployment(
      req.auth!.userId,
      body,
      requestId,
    );
    sendSuccess(res, 201, created);
  },
};
