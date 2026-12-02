import { teamsRepository } from './teams.repository.js';

export const teamsService = {
  async listTeams(tenantId: string) {
    return teamsRepository.findTenantTeams(tenantId);
  },
};
