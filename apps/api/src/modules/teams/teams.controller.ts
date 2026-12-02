import type { Request, Response } from 'express';
import { sendSuccess } from '../../common/response.js';
import { teamsService } from './teams.service.js';

export const teamsController = {
  async list(req: Request, res: Response): Promise<void> {
    const teams = await teamsService.listTeams(req.auth!.tenantId!);
    sendSuccess(res, 200, teams);
  },
};
