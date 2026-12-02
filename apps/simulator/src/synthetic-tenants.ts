import argon2 from 'argon2';
import type { TicketPriority } from '@prisma/client';
import { prisma } from './prisma.js';
import { assertAllowedRequestUrl } from './safety.js';

const SIM_ACTOR_PASSWORD = process.env.SIMULATION_ACTOR_PASSWORD || 'OpsPulse!Sim2026';

let cachedPasswordHash: string | null = null;

async function getSharedSyntheticPasswordHash(): Promise<string> {
  if (!cachedPasswordHash) {
    cachedPasswordHash = await argon2.hash(SIM_ACTOR_PASSWORD, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
  }
  return cachedPasswordHash;
}

export interface SyntheticActorCredentials {
  userId: string;
  email: string;
  role: 'TENANT_ADMIN' | 'AGENT' | 'CUSTOMER';
}

export interface SyntheticTenantContext {
  tenantId: string;
  slug: string;
  name: string;
  admin: SyntheticActorCredentials;
  agent: SyntheticActorCredentials;
  customerActor: SyntheticActorCredentials;
  customerIds: string[];
  teamIds: string[];
}

interface CachedSession {
  accessToken: string;
  expiresAtMs: number;
  refreshCookie?: string;
}

export class SimulatorSessionPool {
  private readonly sessions = new Map<string, CachedSession>();
  private readonly inflight = new Map<string, Promise<string>>();

  constructor(
    private readonly targetBaseUrl: string,
    private readonly allowedHosts: readonly string[],
  ) {}

  async getAccessToken(
    email: string,
    signal: AbortSignal,
    simulationRunId?: string,
  ): Promise<string> {
    const existing = this.sessions.get(email);
    if (existing && existing.expiresAtMs - Date.now() > 60_000) {
      return existing.accessToken;
    }

    const pending = this.inflight.get(email);
    if (pending) {
      return pending;
    }

    const work = this.authenticateOrRefresh(email, existing, signal, simulationRunId).finally(() => {
      this.inflight.delete(email);
    });
    this.inflight.set(email, work);
    return work;
  }

  private async authenticateOrRefresh(
    email: string,
    existing: CachedSession | undefined,
    signal: AbortSignal,
    simulationRunId?: string,
  ): Promise<string> {
    if (existing?.refreshCookie) {
      try {
        const refreshUrl = assertAllowedRequestUrl(
          this.targetBaseUrl,
          '/api/v1/auth/refresh',
          this.allowedHosts,
        );
        const res = await fetch(refreshUrl, {
          method: 'POST',
          signal,
          headers: {
            Cookie: existing.refreshCookie,
            ...(simulationRunId ? { 'X-Simulation-Run-Id': simulationRunId } : {}),
          },
        });
        if (res.ok) {
          const json = (await res.json()) as {
            data?: { accessToken?: string; expiresInSeconds?: number };
          };
          const token = json.data?.accessToken;
          if (token) {
            const cookie = extractRefreshCookie(res) ?? existing.refreshCookie;
            this.sessions.set(email, {
              accessToken: token,
              expiresAtMs: Date.now() + (json.data?.expiresInSeconds ?? 900) * 1000,
              refreshCookie: cookie,
            });
            return token;
          }
        }
      } catch {
        // Fallback cleanly to full password login
      }
    }

    const loginUrl = assertAllowedRequestUrl(
      this.targetBaseUrl,
      '/api/v1/auth/login',
      this.allowedHosts,
    );

    const res = await fetch(loginUrl, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(simulationRunId ? { 'X-Simulation-Run-Id': simulationRunId } : {}),
      },
      body: JSON.stringify({
        email,
        password: SIM_ACTOR_PASSWORD,
      }),
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(`Synthetic actor login failed for ${email} (HTTP ${res.status}): ${bodyText}`);
    }

    const json = (await res.json()) as {
      data?: { accessToken?: string; expiresInSeconds?: number };
    };
    const token = json.data?.accessToken;
    if (!token) {
      throw new Error(`Synthetic actor login response missing accessToken for ${email}`);
    }

    this.sessions.set(email, {
      accessToken: token,
      expiresAtMs: Date.now() + (json.data?.expiresInSeconds ?? 900) * 1000,
      refreshCookie: extractRefreshCookie(res),
    });

    return token;
  }
}

function extractRefreshCookie(res: Response): string | undefined {
  const getSetCookie = (res.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const cookies = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
  for (const raw of cookies) {
    const firstPart = raw.split(';')[0]?.trim();
    if (firstPart && firstPart.startsWith('opspulse_rt=')) {
      return firstPart;
    }
  }
  const single = res.headers.get('set-cookie');
  if (single) {
    const firstPart = single.split(';')[0]?.trim();
    if (firstPart && firstPart.startsWith('opspulse_rt=')) {
      return firstPart;
    }
  }
  return undefined;
}

const SLA_DEFAULTS: ReadonlyArray<{
  priority: TicketPriority;
  name: string;
  firstResponseTargetMinutes: number;
  resolutionTargetMinutes: number;
  businessHoursOnly: boolean;
}> = [
  { priority: 'URGENT', name: 'Sim Urgent 24/7', firstResponseTargetMinutes: 15, resolutionTargetMinutes: 120, businessHoursOnly: false },
  { priority: 'HIGH', name: 'Sim High 24/7', firstResponseTargetMinutes: 60, resolutionTargetMinutes: 480, businessHoursOnly: false },
  { priority: 'MEDIUM', name: 'Sim Standard', firstResponseTargetMinutes: 240, resolutionTargetMinutes: 1440, businessHoursOnly: true },
  { priority: 'LOW', name: 'Sim Low', firstResponseTargetMinutes: 480, resolutionTargetMinutes: 4320, businessHoursOnly: true },
];

export async function ensureSyntheticTenants(params: {
  tenantCount: number;
  customerCount: number;
}): Promise<SyntheticTenantContext[]> {
  const tenantCount = Math.max(1, params.tenantCount);
  const perTenantCustomers = Math.max(2, Math.ceil(params.customerCount / tenantCount));
  const passwordHash = await getSharedSyntheticPasswordHash();

  const roles = await prisma.role.findMany({
    where: { code: { in: ['TENANT_ADMIN', 'AGENT', 'CUSTOMER'] } },
    select: { id: true, code: true },
  });
  const roleMap = new Map(roles.map((r) => [r.code, r.id]));
  const adminRoleId = roleMap.get('TENANT_ADMIN');
  const agentRoleId = roleMap.get('AGENT');
  const customerRoleId = roleMap.get('CUSTOMER');

  if (!adminRoleId || !agentRoleId || !customerRoleId) {
    throw new Error('Required tenant roles (TENANT_ADMIN, AGENT, CUSTOMER) are not seeded in PostgreSQL.');
  }

  const contexts: SyntheticTenantContext[] = [];

  for (let tIdx = 1; tIdx <= tenantCount; tIdx++) {
    const slug = `sim-tenant-${tIdx}`;
    const name = `Sim Enterprise ${tIdx}`;
    const tenant = await prisma.tenant.upsert({
      where: { slug },
      update: { status: 'ACTIVE' },
      create: {
        name,
        slug,
        domain: `${slug}.opspulse.local`,
        plan: tIdx % 2 === 1 ? 'enterprise' : 'growth',
        status: 'ACTIVE',
        settings: {
          ticketPrefix: `SIM${tIdx}`,
          timezone: 'UTC',
          synthetic: true,
        },
      },
    });

    for (const policy of SLA_DEFAULTS) {
      await prisma.slaPolicy.upsert({
        where: {
          tenantId_priority: {
            tenantId: tenant.id,
            priority: policy.priority,
          },
        },
        update: {},
        create: {
          tenantId: tenant.id,
          name: policy.name,
          priority: policy.priority,
          firstResponseTargetMinutes: policy.firstResponseTargetMinutes,
          resolutionTargetMinutes: policy.resolutionTargetMinutes,
          businessHoursOnly: policy.businessHoursOnly,
          isActive: true,
        },
      });
    }

    const techTeam = await prisma.team.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: 'Technical Support' } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: 'Technical Support',
        description: 'Synthetic Tier-2 technical escalation queue',
      },
    });

    const csTeam = await prisma.team.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: 'Customer Success' } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: 'Customer Success',
        description: 'Synthetic onboarding and account inquiries',
      },
    });

    await prisma.workflow.upsert({
      where: { tenantId_name: { tenantId: tenant.id, name: 'High Priority Auto Triage' } },
      update: {},
      create: {
        tenantId: tenant.id,
        name: 'High Priority Auto Triage',
        description: 'Auto-route high & urgent synthetic tickets to Technical Support',
        triggerEvent: 'ticket.created',
        conditions: { priorityIn: ['HIGH', 'URGENT'] },
        actions: [{ type: 'route_team', teamName: 'Technical Support' }],
        status: 'ACTIVE',
      },
    });

    const adminUser = await ensureTenantUser({
      tenantId: tenant.id,
      email: `sim.admin@${slug}.opspulse.local`,
      firstName: 'Sim',
      lastName: `Admin ${tIdx}`,
      passwordHash,
      roleId: adminRoleId,
    });

    const agentUser = await ensureTenantUser({
      tenantId: tenant.id,
      email: `sim.agent@${slug}.opspulse.local`,
      firstName: 'Sim',
      lastName: `Agent ${tIdx}`,
      passwordHash,
      roleId: agentRoleId,
    });

    await prisma.teamMember.upsert({
      where: { teamId_userId: { teamId: techTeam.id, userId: agentUser.id } },
      update: {},
      create: {
        tenantId: tenant.id,
        teamId: techTeam.id,
        userId: agentUser.id,
        roleInTeam: 'AGENT',
      },
    });

    const portalUser = await ensureTenantUser({
      tenantId: tenant.id,
      email: `sim.customer@${slug}.opspulse.local`,
      firstName: 'Sim',
      lastName: `Customer ${tIdx}`,
      passwordHash,
      roleId: customerRoleId,
    });

    const customerIds: string[] = [];
    for (let cIdx = 1; cIdx <= perTenantCustomers; cIdx++) {
      const custEmail = `customer.${cIdx}@${slug}.example`;
      const customer = await prisma.customer.upsert({
        where: { tenantId_email: { tenantId: tenant.id, email: custEmail } },
        update: cIdx === 1 ? { portalUserId: portalUser.id } : {},
        create: {
          tenantId: tenant.id,
          firstName: `Synthetic`,
          lastName: `User ${tIdx}-${cIdx}`,
          email: custEmail,
          company: `${name} Client ${cIdx}`,
          status: cIdx % 3 === 0 ? 'VIP' : 'ACTIVE',
          source: 'WEB_SIGNUP',
          ownerUserId: adminUser.id,
          ...(cIdx === 1 ? { portalUserId: portalUser.id } : {}),
        },
      });
      customerIds.push(customer.id);
    }

    contexts.push({
      tenantId: tenant.id,
      slug,
      name,
      admin: { userId: adminUser.id, email: adminUser.email, role: 'TENANT_ADMIN' },
      agent: { userId: agentUser.id, email: agentUser.email, role: 'AGENT' },
      customerActor: { userId: portalUser.id, email: portalUser.email, role: 'CUSTOMER' },
      customerIds,
      teamIds: [techTeam.id, csTeam.id],
    });
  }

  return contexts;
}

async function ensureTenantUser(params: {
  tenantId: string;
  email: string;
  firstName: string;
  lastName: string;
  passwordHash: string;
  roleId: string;
}) {
  const user = await prisma.user.upsert({
    where: { email: params.email },
    update: { passwordHash: params.passwordHash, status: 'ACTIVE' },
    create: {
      email: params.email,
      firstName: params.firstName,
      lastName: params.lastName,
      passwordHash: params.passwordHash,
      status: 'ACTIVE',
    },
  });

  const membership = await prisma.membership.upsert({
    where: { tenantId_userId: { tenantId: params.tenantId, userId: user.id } },
    update: { status: 'ACTIVE' },
    create: {
      tenantId: params.tenantId,
      userId: user.id,
      status: 'ACTIVE',
      isDefault: true,
    },
  });

  await prisma.membershipRole.upsert({
    where: { membershipId_roleId: { membershipId: membership.id, roleId: params.roleId } },
    update: {},
    create: {
      tenantId: params.tenantId,
      membershipId: membership.id,
      roleId: params.roleId,
    },
  });

  return user;
}
