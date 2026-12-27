import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { PermissionKey, RoleName } from '@rasana/shared';

export const PERMISSIONS_KEY = 'rasana:permissions';
export const ORG_ROLES_KEY = 'rasana:org-roles';

/** Requires the caller's organization role to grant all listed permissions. */
export const RequirePermissions = (...permissions: PermissionKey[]) => SetMetadata(PERMISSIONS_KEY, permissions);
/** Requires the caller's organization role to be one of the listed roles. */
export const RequireOrgRoles = (...roles: RoleName[]) => SetMetadata(ORG_ROLES_KEY, roles);

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  locale: string;
  emailVerified: boolean;
  sessionId: string;
}

export interface OrgMembershipContext {
  organizationId: string;
  membershipId: string;
  role: RoleName;
  permissions: PermissionKey[];
}

export interface AuthRequest extends Request {
  requestId?: string;
  user?: AuthenticatedUser;
  membership?: OrgMembershipContext;
  organizationId?: string;
}

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
  const req = ctx.switchToHttp().getRequest<AuthRequest>();
  return req.user as AuthenticatedUser;
});

export const CurrentOrg = createParamDecorator((_data: unknown, ctx: ExecutionContext): OrgMembershipContext => {
  const req = ctx.switchToHttp().getRequest<AuthRequest>();
  return req.membership as OrgMembershipContext;
});

export const OrgId = createParamDecorator((_data: unknown, ctx: ExecutionContext): string => {
  const req = ctx.switchToHttp().getRequest<AuthRequest>();
  return req.membership?.organizationId as string;
});
