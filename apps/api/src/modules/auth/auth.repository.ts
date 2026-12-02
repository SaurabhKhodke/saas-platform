import type {
  AuthenticatedTenantSummary,
  AuthenticatedUserSummary,
  PermissionCode,
  RoleCode,
  TenantStatus,
  UserStatus,
} from '@opspulse/shared-types';
import { prisma } from '../../infrastructure/database/prisma.js';
import type { AuthContext } from './auth.types.js';

const userAuthInclude = {
  platformRole: {
    include: {
      rolePermissions: {
        include: {
          permission: true,
        },
      },
    },
  },
  memberships: {
    include: {
      tenant: true,
      customerPortalProfile: {
        select: { id: true },
      },
      membershipRoles: {
        include: {
          role: {
            include: {
              rolePermissions: {
                include: {
                  permission: true,
                },
              },
            },
          },
        },
      },
    },
  },
} as const;

export type UserWithAuthRelations = NonNullable<
  Awaited<ReturnType<typeof findUserWithAuthById>>
>;

export async function findUserWithAuthByEmail(email: string) {
  return prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
    include: userAuthInclude,
  });
}

export async function findUserWithAuthById(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    include: userAuthInclude,
  });
}

export function resolvePrincipalFromUser(
  user: UserWithAuthRelations,
  preferredTenantId?: string | null,
  preferredTenantSlug?: string,
): {
  context: AuthContext;
  summary: AuthenticatedUserSummary;
} | null {
  if (user.status !== 'ACTIVE') {
    return null;
  }

  if (user.platformRole && user.platformRole.scope === 'PLATFORM') {
    const permissions = Array.from(
      new Set(
        user.platformRole.rolePermissions.map(
          (rp) => rp.permission.code as PermissionCode,
        ),
      ),
    );
    const roleCode = user.platformRole.code as RoleCode;

    const context: AuthContext = {
      userId: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      scope: 'PLATFORM',
      platformRole: roleCode,
      tenantId: null,
      membershipId: null,
      roles: [roleCode],
      permissions,
      customerProfileId: null,
    };

    const summary: AuthenticatedUserSummary = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      status: user.status as UserStatus,
      scope: 'PLATFORM',
      platformRole: roleCode,
      activeTenant: null,
      permissions,
    };

    return { context, summary };
  }

  const activeMemberships = user.memberships.filter(
    (m) => m.status === 'ACTIVE' && m.tenant.status === 'ACTIVE',
  );

  let selected: (typeof activeMemberships)[number] | undefined;
  if (preferredTenantSlug) {
    selected = activeMemberships.find((m) => m.tenant.slug === preferredTenantSlug);
  } else if (preferredTenantId) {
    selected = activeMemberships.find((m) => m.tenantId === preferredTenantId);
  } else {
    selected = activeMemberships.find((m) => m.isDefault) ?? activeMemberships[0];
  }

  if (!selected) {
    return null;
  }

  const roles = selected.membershipRoles.map((mr) => mr.role.code as RoleCode);
  const permissions = Array.from(
    new Set(
      selected.membershipRoles.flatMap((mr) =>
        mr.role.rolePermissions.map((rp) => rp.permission.code as PermissionCode),
      ),
    ),
  );
  const customerProfileId = selected.customerPortalProfile?.id ?? null;

  const activeTenant: AuthenticatedTenantSummary = {
    id: selected.tenant.id,
    name: selected.tenant.name,
    slug: selected.tenant.slug,
    domain: selected.tenant.domain,
    status: selected.tenant.status as TenantStatus,
    roles,
    membershipId: selected.id,
    customerProfileId,
  };

  const context: AuthContext = {
    userId: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    scope: 'TENANT',
    platformRole: null,
    tenantId: selected.tenant.id,
    membershipId: selected.id,
    roles,
    permissions,
    customerProfileId,
  };

  const summary: AuthenticatedUserSummary = {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    status: user.status as UserStatus,
    scope: 'TENANT',
    platformRole: null,
    activeTenant,
    permissions,
  };

  return { context, summary };
}

export const authRepository = {
  findUserWithAuthByEmail,
  findUserWithAuthById,

  async createRefreshToken(data: {
    id: string;
    userId: string;
    tenantId: string | null;
    familyId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent?: string;
    ipAddress?: string;
  }) {
    return prisma.refreshToken.create({
      data: {
        id: data.id,
        userId: data.userId,
        tenantId: data.tenantId,
        familyId: data.familyId,
        tokenHash: data.tokenHash,
        expiresAt: data.expiresAt,
        userAgent: data.userAgent ?? null,
        ipAddress: data.ipAddress ?? null,
      },
    });
  },

  async updateUserLastLogin(userId: string) {
    return prisma.user.update({
      where: { id: userId },
      data: { lastLoginAt: new Date() },
    });
  },

  async findRefreshTokenByHash(tokenHash: string) {
    return prisma.refreshToken.findUnique({
      where: { tokenHash },
    });
  },

  async revokeTokenFamily(familyId: string) {
    return prisma.refreshToken.updateMany({
      where: {
        familyId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  },

  async revokeRefreshTokenByHash(tokenHash: string) {
    return prisma.refreshToken.updateMany({
      where: {
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  },

  async rotateRefreshToken(params: {
    oldTokenId: string;
    newTokenId: string;
    userId: string;
    tenantId: string | null;
    familyId: string;
    newTokenHash: string;
    expiresAt: Date;
    userAgent?: string;
    ipAddress?: string;
  }) {
    return prisma.$transaction(async (tx) => {
      await tx.refreshToken.update({
        where: { id: params.oldTokenId },
        data: {
          revokedAt: new Date(),
          replacedByTokenId: params.newTokenId,
        },
      });

      return tx.refreshToken.create({
        data: {
          id: params.newTokenId,
          userId: params.userId,
          tenantId: params.tenantId,
          familyId: params.familyId,
          tokenHash: params.newTokenHash,
          expiresAt: params.expiresAt,
          userAgent: params.userAgent ?? null,
          ipAddress: params.ipAddress ?? null,
        },
      });
    });
  },

  async recordAuditLog(data: {
    tenantId: string | null;
    actorUserId: string;
    actorType: 'USER' | 'PLATFORM_ADMIN';
    action: string;
    resourceType: string;
    resourceId?: string;
    summary: string;
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
  }) {
    return prisma.auditLog.create({
      data: {
        tenantId: data.tenantId,
        actorUserId: data.actorUserId,
        actorType: data.actorType,
        action: data.action,
        resourceType: data.resourceType,
        resourceId: data.resourceId ?? null,
        summary: data.summary,
        ipAddress: data.ipAddress ?? null,
        userAgent: data.userAgent ?? null,
        requestId: data.requestId ?? null,
      },
    });
  },
};
