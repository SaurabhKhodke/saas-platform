import type { Request, Response } from 'express';
import type {
  FaultKillSwitchInput,
  StartFaultExperimentInput,
  StopFaultExperimentInput,
} from '@opspulse/validation';
import { sendSuccess } from '../../common/response.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { faultExperimentsService } from './fault-experiments.service.js';

export const faultExperimentsController = {
  async catalog(_req: Request, res: Response): Promise<void> {
    const data = await faultExperimentsService.getCatalogAndState();
    sendSuccess(res, 200, data);
  },

  async listRuns(_req: Request, res: Response): Promise<void> {
    const data = await faultExperimentsService.listRuns();
    sendSuccess(res, 200, data);
  },

  async getRunById(_req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { runId: string }>;
    const data = await faultExperimentsService.getRunDetail(params.runId);
    sendSuccess(res, 200, data);
  },

  async start(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      StartFaultExperimentInput | undefined,
      unknown,
      { experimentId: string }
    >;
    const requestId = res.locals.requestId as string | undefined;
    const data = await faultExperimentsService.startExperiment({
      experimentKey: params.experimentId,
      actorUserId: req.auth!.userId,
      input: body ?? {},
      requestId,
    });
    sendSuccess(res, 201, data);
  },

  async stop(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      StopFaultExperimentInput | undefined,
      unknown,
      { runId: string }
    >;
    const requestId = res.locals.requestId as string | undefined;
    const data = await faultExperimentsService.stopExperiment({
      runId: params.runId,
      actorUserId: req.auth!.userId,
      reason: body?.reason,
      requestId,
    });
    sendSuccess(res, 200, data);
  },

  async verify(req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { runId: string }>;
    const requestId = res.locals.requestId as string | undefined;
    const data = await faultExperimentsService.verifyRecovery({
      runId: params.runId,
      actorUserId: req.auth!.userId,
      requestId,
    });
    sendSuccess(res, 200, data);
  },

  async killSwitch(req: Request, res: Response): Promise<void> {
    const { body } = res.locals.validated as ValidatedData<FaultKillSwitchInput>;
    const requestId = res.locals.requestId as string | undefined;
    const data = await faultExperimentsService.setKillSwitch({
      actorUserId: req.auth!.userId,
      input: body,
      requestId,
    });
    sendSuccess(res, 200, data);
  },
};
