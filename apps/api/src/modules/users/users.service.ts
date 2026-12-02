import { authService } from '../auth/auth.service.js';
import type { AuthContext } from '../auth/auth.types.js';
import { usersRepository } from './users.repository.js';

export const usersService = {
  async getCurrentUser(auth: AuthContext) {
    return authService.getMe(auth.userId, auth.tenantId);
  },

  async listTenantUsers(tenantId: string) {
    return usersRepository.findTenantUsers(tenantId);
  },
};
