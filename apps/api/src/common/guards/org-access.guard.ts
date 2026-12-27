import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PermissionKey, ROLE_PERMISSIONS, ROLE_RANK, RoleName } from '@rasana/shared';
import { AuthRequest } from '../decorators/auth.decorators';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ORG_ROLES_KEY, PERMISSIONS_KEY } from '../decorators/auth.decorators';
import { AppException } from '../utils/app-exception';
import { PrismaService } from '../prisma/prisma.service';

export const ORG_HEADER = 'x-organization-id';

/**
 * Tenant isolation + RBAC guard. Runs after JwtAuthGuard on every non-public route.
 *
 * 1. Resolves the organization from the `X-Organization-Id` header (or `:orgId` route param)
 *    and loads the caller's ACTIVE membership — client-supplied IDs are never trusted without
 *    this lookup. A non-member gets 403 (indistinguishable from "does not exist").
 * 2. Enforces the permissions declared with @RequirePermissions on the route.
 * 3. Enforces @RequireOrgRoles when present.
 *
 * Routes without an organization requirement are allowed once authenticated (e.g. /auth/me,
 * /organizations list). Organization-scoped services additionally filter every query by
 * `organizationId` taken from `req.membership`, never from request input.
 */
@Injectable()
export class OrgAccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [context.getHandler(), context.getClass()]);
    if (isPublic) return true;
    const req = context.switchToHttp().getRequest<AuthRequest>();
    if (!req.user) throw AppException.unauthorized('UNAUTHENTICATED', 'Authentication is required');

    const requiredPermissions = this.reflector.getAllAndOverride<PermissionKey[]>(PERMISSIONS_KEY, [context.getHandler(), context.getClass()]) ?? [];
    const requiredRoles = this.reflector.getAllAndOverride<RoleName[]>(ORG_ROLES_KEY, [context.getHandler(), context.getClass()]) ?? [];

    const headerOrg = req.headers[ORG_HEADER];
    const orgIdFromRequest = (typeof headerOrg === 'string' && headerOrg.trim()) || (typeof req.params?.orgId === 'string' && req.params.orgId) || undefined;

    if (!orgIdFromRequest) {
      if (requiredPermissions.length || requiredRoles.length) {
        throw AppException.badRequest('ORGANIZATION_REQUIRED', 'An organization context (X-Organization-Id header) is required');
      }
      return true;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orgIdFromRequest)) {
      throw AppException.forbidden('ORG_ACCESS_DENIED', 'You do not have access to this organization');
    }

    const membership = await this.prisma.organizationMember.findFirst({
      where: { organizationId: orgIdFromRequest, userId: req.user.id, status: 'ACTIVE', deletedAt: null, organization: { deletedAt: null } },
      select: { id: true, organizationId: true, role: { select: { name: true } } },
    });
    if (!membership) throw AppException.forbidden('ORG_ACCESS_DENIED', 'You do not have access to this organization');

    const role = membership.role.name as RoleName;
    const permissions = ROLE_PERMISSIONS[role] ?? [];
    req.membership = { organizationId: membership.organizationId, membershipId: membership.id, role, permissions };

    if (requiredRoles.length && !requiredRoles.includes(role)) {
      throw AppException.forbidden('INSUFFICIENT_ROLE', 'Your role does not allow this operation');
    }
    const missing = requiredPermissions.filter((p) => !permissions.includes(p));
    if (missing.length) {
      throw AppException.forbidden('INSUFFICIENT_PERMISSIONS', 'You do not have permission to perform this action');
    }
    return true;
  }
}

export { ROLE_RANK };
