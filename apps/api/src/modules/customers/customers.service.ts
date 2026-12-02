import { PERMISSIONS } from '@opspulse/shared-types';
import type {
  CreateCustomerInput,
  CustomerListQuery,
  UpdateCustomerInput,
} from '@opspulse/validation';
import { ForbiddenError, NotFoundError, ValidationError } from '../../common/errors.js';
import { buildPaginationMeta } from '../../common/pagination.js';
import { buildTenantCacheKey, cacheService } from '../../infrastructure/cache/cache.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { customersRepository } from './customers.repository.js';

function isCustomerSelfScoped(auth: AuthContext): boolean {
  return (
    auth.roles.includes('CUSTOMER') &&
    !auth.permissions.includes(PERMISSIONS.CUSTOMERS_UPDATE)
  );
}

export const customersService = {
  async listCustomers(auth: AuthContext, query: CustomerListQuery) {
    const tenantId = auth.tenantId!;
    const restrictedId = isCustomerSelfScoped(auth) ? auth.customerProfileId : undefined;
    const { items, total } = await customersRepository.findMany(
      tenantId,
      query,
      restrictedId,
    );

    return {
      items,
      pagination: buildPaginationMeta(query.page, query.pageSize, total),
    };
  },

  async getCustomer(auth: AuthContext, customerId: string) {
    const tenantId = auth.tenantId!;
    if (isCustomerSelfScoped(auth) && auth.customerProfileId !== customerId) {
      throw new ForbiddenError('Customers can only view their own profile.');
    }

    const { value: customer } = await cacheService.getOrSet({
      key: buildTenantCacheKey(tenantId, `customer:${customerId}`),
      fetcher: () => customersRepository.findById(tenantId, customerId),
    });
    if (!customer) {
      throw new NotFoundError('Customer not found.');
    }
    return customer;
  },

  async getCustomerActivities(auth: AuthContext, customerId: string) {
    const tenantId = auth.tenantId!;
    if (isCustomerSelfScoped(auth) && auth.customerProfileId !== customerId) {
      throw new ForbiddenError('Customers can only view their own activity timeline.');
    }

    const existing = await customersRepository.findById(tenantId, customerId);
    if (!existing) {
      throw new NotFoundError('Customer not found.');
    }

    return customersRepository.findActivities(tenantId, customerId);
  },

  async createCustomer(
    auth: AuthContext,
    input: CreateCustomerInput,
    requestId: string,
  ) {
    const tenantId = auth.tenantId!;
    if (input.ownerUserId) {
      const validOwner = await customersRepository.verifyTenantMember(
        tenantId,
        input.ownerUserId,
      );
      if (!validOwner) {
        throw new ValidationError('Specified customer owner does not belong to this tenant.');
      }
    }

    const created = await customersRepository.create({
      tenantId,
      actorUserId: auth.userId,
      requestId,
      input,
    });

    await Promise.all([
      cacheService.invalidateKeys(buildTenantCacheKey(tenantId, 'summary')),
      cacheService.invalidateTenantDashboard(tenantId),
    ]);

    return created;
  },

  async updateCustomer(
    auth: AuthContext,
    customerId: string,
    input: UpdateCustomerInput,
    requestId: string,
  ) {
    const tenantId = auth.tenantId!;
    const existing = await customersRepository.findById(tenantId, customerId);
    if (!existing) {
      throw new NotFoundError('Customer not found.');
    }

    if (input.ownerUserId) {
      const validOwner = await customersRepository.verifyTenantMember(
        tenantId,
        input.ownerUserId,
      );
      if (!validOwner) {
        throw new ValidationError('Specified customer owner does not belong to this tenant.');
      }
    }

    const updated = await customersRepository.update({
      tenantId,
      customerId,
      actorUserId: auth.userId,
      requestId,
      previousStatus: existing.status,
      input,
    });

    await Promise.all([
      cacheService.invalidateKeys(buildTenantCacheKey(tenantId, `customer:${customerId}`)),
      cacheService.invalidateTenantDashboard(tenantId),
    ]);

    return updated;
  },

  async archiveCustomer(
    auth: AuthContext,
    customerId: string,
    requestId: string,
  ) {
    const tenantId = auth.tenantId!;
    const existing = await customersRepository.findById(tenantId, customerId);
    if (!existing) {
      throw new NotFoundError('Customer not found.');
    }

    const archived = await customersRepository.archive({
      tenantId,
      customerId,
      actorUserId: auth.userId,
      requestId,
    });

    await Promise.all([
      cacheService.invalidateKeys(
        buildTenantCacheKey(tenantId, `customer:${customerId}`),
        buildTenantCacheKey(tenantId, 'summary'),
      ),
      cacheService.invalidateTenantDashboard(tenantId),
    ]);

    return archived;
  },
};
