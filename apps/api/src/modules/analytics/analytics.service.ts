import { PERMISSIONS } from '@opspulse/shared-types';
import { buildTenantCacheKey, cacheService } from '../../infrastructure/cache/cache.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { analyticsRepository } from './analytics.repository.js';

export const analyticsService = {
  async getTenantDashboard(auth: AuthContext) {
    const tenantId = auth.tenantId!;
    const isCustomerOnly =
      auth.roles.includes('CUSTOMER') &&
      !auth.permissions.includes(PERMISSIONS.TICKETS_UPDATE);

    const cacheKey = isCustomerOnly
      ? buildTenantCacheKey(tenantId, `dashboard:customer:${auth.customerProfileId ?? 'none'}`)
      : buildTenantCacheKey(tenantId, 'dashboard:staff');

    const { value } = await cacheService.getOrSet({
      key: cacheKey,
      ttlSeconds: 30,
      fetcher: () =>
        analyticsRepository.getTenantDashboard(
          tenantId,
          isCustomerOnly ? auth.customerProfileId : undefined,
        ),
    });

    return value;
  },
};
