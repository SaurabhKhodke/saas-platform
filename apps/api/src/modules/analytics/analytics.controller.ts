import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/response.js';
import { analyticsService } from './analytics.service.js';

export const analyticsController = {
  async dashboard(req: Request, res: Response): Promise<void> {
    const data = await analyticsService.getTenantDashboard(req.auth!);
    sendSuccess(res, 200, data);
  },
};
