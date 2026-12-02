import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/response.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { tenantsService } from './tenants.service.js';

export const tenantsController = {
  async list(req: Request, res: Response): Promise<void> {
    const tenants = await tenantsService.listTenants(req.auth!);
    sendSuccess(res, 200, tenants);
  },

  async getById(req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<
      unknown,
      unknown,
      { tenantId: string }
    >;
    const tenant = await tenantsService.getTenantById(req.auth!, params.tenantId);
    sendSuccess(res, 200, tenant);
  },
};
