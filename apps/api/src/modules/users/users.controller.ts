import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/response.js';
import { usersService } from './users.service.js';

export const usersController = {
  async me(req: Request, res: Response): Promise<void> {
    const user = await usersService.getCurrentUser(req.auth!);
    sendSuccess(res, 200, { user });
  },

  async list(req: Request, res: Response): Promise<void> {
    const users = await usersService.listTenantUsers(req.auth!.tenantId!);
    sendSuccess(res, 200, users);
  },
};
