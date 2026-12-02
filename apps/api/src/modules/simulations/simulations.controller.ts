import type { Request, Response } from 'express';
import type {
  CreateSimulationInput,
  KillSwitchInput,
  StopSimulationInput,
} from '@opspulse/validation';
import { sendSuccess } from '../../common/response.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { simulationsService } from './simulations.service.js';

export const simulationsController = {
  async config(_req: Request, res: Response): Promise<void> {
    const data = await simulationsService.getEffectiveConfig();
    sendSuccess(res, 200, data);
  },

  async list(_req: Request, res: Response): Promise<void> {
    const data = await simulationsService.listSimulations();
    sendSuccess(res, 200, data);
  },

  async getById(_req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { id: string }>;
    const data = await simulationsService.getSimulationById(params.id);
    sendSuccess(res, 200, data);
  },

  async start(req: Request, res: Response): Promise<void> {
    const { body } = res.locals.validated as ValidatedData<CreateSimulationInput>;
    const requestId = res.locals.requestId as string | undefined;
    const data = await simulationsService.startSimulation(req.auth!.userId, body, requestId);
    sendSuccess(res, 201, data);
  },

  async stop(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      StopSimulationInput | undefined,
      unknown,
      { id: string }
    >;
    const requestId = res.locals.requestId as string | undefined;
    const data = await simulationsService.stopSimulation(
      params.id,
      req.auth!.userId,
      body?.reason,
      requestId,
    );
    sendSuccess(res, 200, data);
  },

  async killSwitch(req: Request, res: Response): Promise<void> {
    const { body } = res.locals.validated as ValidatedData<KillSwitchInput>;
    const requestId = res.locals.requestId as string | undefined;
    const data = await simulationsService.setKillSwitch(req.auth!.userId, body, requestId);
    sendSuccess(res, 200, data);
  },
};
