import type {
  AuthScope,
  AuthenticatedUserSummary,
  PermissionCode,
  RoleCode,
} from '@opspulse/shared-types';

export interface AuthContext {
  userId: string;
  email: string;
  firstName: string;
  lastName: string;
  scope: AuthScope;
  platformRole: RoleCode | null;
  tenantId: string | null;
  membershipId: string | null;
  roles: RoleCode[];
  permissions: PermissionCode[];
  customerProfileId: string | null;
}

export interface AccessTokenPayload {
  sub: string;
  type: 'access';
  scope: AuthScope;
  tid: string | null;
  jti: string;
}

export interface LoginResult {
  accessToken: string;
  expiresInSeconds: number;
  refreshToken: string;
  user: AuthenticatedUserSummary;
}
