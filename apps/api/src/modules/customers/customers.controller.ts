import type { Request, Response } from 'express';
import type {
  CreateCustomerInput,
  CustomerListQuery,
  UpdateCustomerInput,
} from '@opspulse/validation';
import { sendSuccess } from '../../common/response.js';
import { getRequestCorrelationId } from '../../middleware/request-context.js';
import type { ValidatedData } from '../../middleware/validate.js';
import { customersService } from './customers.service.js';

export const customersController = {
  async list(req: Request, res: Response): Promise<void> {
    const { query } = res.locals.validated as ValidatedData<unknown, CustomerListQuery>;
    const result = await customersService.listCustomers(req.auth!, query);
    sendSuccess(res, 200, result.items, { pagination: result.pagination });
  },

  async getById(req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { id: string }>;
    const customer = await customersService.getCustomer(req.auth!, params.id);
    sendSuccess(res, 200, customer);
  },

  async getActivities(req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { id: string }>;
    const activities = await customersService.getCustomerActivities(req.auth!, params.id);
    sendSuccess(res, 200, activities);
  },

  async create(req: Request, res: Response): Promise<void> {
    const { body } = res.locals.validated as ValidatedData<CreateCustomerInput>;
    const correlationId = getRequestCorrelationId(res);
    const created = await customersService.createCustomer(req.auth!, body, correlationId);
    sendSuccess(res, 201, created);
  },

  async update(req: Request, res: Response): Promise<void> {
    const { params, body } = res.locals.validated as ValidatedData<
      UpdateCustomerInput,
      unknown,
      { id: string }
    >;
    const correlationId = getRequestCorrelationId(res);
    const updated = await customersService.updateCustomer(
      req.auth!,
      params.id,
      body,
      correlationId,
    );
    sendSuccess(res, 200, updated);
  },

  async archive(req: Request, res: Response): Promise<void> {
    const { params } = res.locals.validated as ValidatedData<unknown, unknown, { id: string }>;
    const correlationId = getRequestCorrelationId(res);
    const archived = await customersService.archiveCustomer(
      req.auth!,
      params.id,
      correlationId,
    );
    sendSuccess(res, 200, archived);
  },
};
