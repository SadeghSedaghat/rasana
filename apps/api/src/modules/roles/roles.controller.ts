import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSION_DEFINITIONS, PERMISSIONS, ROLE_DESCRIPTIONS, ROLE_NAMES, ROLE_PERMISSIONS, ROLE_RANK } from '@rasana/shared';
import { CurrentOrg, RequirePermissions } from '../../common/decorators/auth.decorators';

@ApiTags('Roles & Permissions')
@ApiBearerAuth()
@Controller('roles')
export class RolesController {
  @Get()
  @RequirePermissions(PERMISSIONS.ROLES_READ)
  @ApiOperation({ summary: 'List roles, their permissions and the permission catalogue' })
  list(@CurrentOrg() org: { role: string }) {
    return {
      roles: ROLE_NAMES.map((name) => ({
        name,
        description: ROLE_DESCRIPTIONS[name],
        rank: ROLE_RANK[name],
        permissions: ROLE_PERMISSIONS[name],
        memberCount: undefined,
      })),
      permissions: PERMISSION_DEFINITIONS,
      currentRole: org.role,
    };
  }
}
