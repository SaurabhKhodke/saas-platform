import { PERMISSIONS } from '@opspulse/shared-types';
import { ForbiddenError, NotFoundError } from '../../common/errors.js';
import { buildTenantCacheKey, cacheService } from '../../infrastructure/cache/cache.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { tenantsRepository } from './tenants.repository.js';

export const tenantsService = {
  async listTenants(auth: AuthContext) {
    if (auth.scope === 'PLATFORM') {
      if (!auth.permissions.includes(PERMISSIONS.PLATFORM_TENANTS_READ)) {
        throw new ForbiddenError('Missing platform.tenants.read permission.');
      }
      return tenantsRepository.findMany();
    }

    if (!auth.tenantId || !auth.permissions.includes(PERMISSIONS.TENANT_READ)) {
      throw new ForbiddenError('Missing tenant.read permission.');
    }

    const { value: tenant } = await cacheService.getOrSet({
      key: buildTenantCacheKey(auth.tenantId, 'summary'),
      fetcher: () => tenantsRepository.findById(auth.tenantId!),
    });
    return tenant ? [tenant] : [];
  },

  async getTenantById(auth: AuthContext, tenantId: string) {
    if (auth.scope === 'PLATFORM') {
      if (!auth.permissions.includes(PERMISSIONS.PLATFORM_TENANTS_READ)) {
        throw new ForbiddenError('Missing platform.tenants.read permission.');
      }
      const { value: tenant } = await cacheService.getOrSet({
        key: buildTenantCacheKey(tenantId, 'summary'),
        fetcher: () => tenantsRepository.findById(tenantId),
      });
      if (!tenant) {
        throw new NotFoundError('Tenant not found.');
      }
      return tenant;
    }

    if (!auth.permissions.includes(PERMISSIONS.TENANT_READ)) {
      throw new ForbiddenError('Missing tenant.read permission.');
    }

    if (auth.tenantId !== tenantId) {
      throw new ForbiddenError('Cannot access another tenant workspace.');
    }

    const { value: tenant } = await cacheService.getOrSet({
      key: buildTenantCacheKey(tenantId, 'summary'),
      fetcher: () => tenantsRepository.findById(tenantId),
    });
    if (!tenant) {
      throw new NotFoundError('Tenant not found.');
    }
    return tenant;
  },
};
