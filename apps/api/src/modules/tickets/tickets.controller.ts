import type { Request, Response } from 'express';
import type {
  AssignTicketInput,
  CreateTicketCommentInput,
  CreateTicketInput,
  ResolveTicketInput,
  TicketListQuery,
  UpdateTicketInput,
} from '@opspulse/validation';
import { sendSuccess } from '../../common/response.js';
import { getRequestCorrelationId } from '../../middleware/request-context.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { ticketsService } from './tickets.service.js';

export const ticketsController = {
  async list(req: Request, res: Response): Promise<void> {
    const { query } = res.locals.validated as ValidatedData<unknown, TicketListQuery>;
    const result = await ticketsService.listTickets(req.auth!, query);
    sendSuccess(res, 200, result.items, { pagination: result.pagination });
  },

  async getById(req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { id: string }>;
    const ticket = await ticketsService.getTicket(req.auth!, params.id);
    sendSuccess(res, 200, ticket);
  },

  async create(req: Request, res: Response): Promise<void> {
    const { body } = res.locals.validated as ValidatedData<CreateTicketInput>;
    const correlationId = getRequestCorrelationId(res);
    const idempotencyKey = req.header('idempotency-key')?.trim() || undefined;
    const result = await ticketsService.createTicket(
      req.auth!,
      body,
      correlationId,
      idempotencyKey,
    );
    sendSuccess(res, result.replayed ? 200 : 201, result.ticket, {
      idempotentReplay: result.replayed,
    });
  },

  async update(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      UpdateTicketInput,
      unknown,
      { id: string }
    >;
    const correlationId = getRequestCorrelationId(res);
    const updated = await ticketsService.updateTicket(
      req.auth!,
      params.id,
      body,
      correlationId,
    );
    sendSuccess(res, 200, updated);
  },

  async assign(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      AssignTicketInput,
      unknown,
      { id: string }
    >;
    const correlationId = getRequestCorrelationId(res);
    const assigned = await ticketsService.assignTicket(
      req.auth!,
      params.id,
      body,
      correlationId,
    );
    sendSuccess(res, 200, assigned);
  },

  async addComment(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      CreateTicketCommentInput,
      unknown,
      { id: string }
    >;
    const correlationId = getRequestCorrelationId(res);
    const comment = await ticketsService.addComment(
      req.auth!,
      params.id,
      body,
      correlationId,
    );
    sendSuccess(res, 201, comment);
  },

  async resolve(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      ResolveTicketInput,
      unknown,
      { id: string }
    >;
    const correlationId = getRequestCorrelationId(res);
    const resolved = await ticketsService.resolveTicket(
      req.auth!,
      params.id,
      body?.resolutionNote,
      correlationId,
    );
    sendSuccess(res, 200, resolved);
  },
};
