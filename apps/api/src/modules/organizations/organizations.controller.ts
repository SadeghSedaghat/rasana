import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '@rasana/shared';
import { AuthRequest, CurrentOrg, CurrentUser, OrgId, RequireOrgRoles, RequirePermissions } from '../../common/decorators/auth.decorators';
import { clientIp, userAgent } from '../../common/utils/request';
import { AcceptInvitationDto, CreateOrganizationDto, InviteMemberDto, UpdateMemberDto, UpdateOrganizationDto, UpdateSettingsDto } from './dto/organization.dto';
import { ActorMeta, OrganizationsService } from './organizations.service';

function actor(req: AuthRequest): ActorMeta {
  return { userId: req.user!.id, email: req.user!.email, ip: clientIp(req), userAgent: userAgent(req) };
}

@ApiTags('Organizations')
@ApiBearerAuth()
@Controller()
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Get('organizations')
  @ApiOperation({ summary: 'List organizations the current user belongs to' })
  list(@CurrentUser() user: { id: string }) {
    return this.orgs.listForUser(user.id);
  }

  @Post('organizations')
  @ApiOperation({ summary: 'Create a new organization (caller becomes Owner)' })
  create(@Body() dto: CreateOrganizationDto, @Req() req: AuthRequest) {
    return this.orgs.create(dto, actor(req));
  }

  @Get('organizations/current')
  @RequirePermissions(PERMISSIONS.ORG_READ)
  @ApiOperation({ summary: 'Get the current organization' })
  get(@OrgId() orgId: string) {
    return this.orgs.get(orgId);
  }

  @Patch('organizations/current')
  @RequirePermissions(PERMISSIONS.ORG_UPDATE)
  @ApiOperation({ summary: 'Update the current organization' })
  update(@OrgId() orgId: string, @Body() dto: UpdateOrganizationDto, @Req() req: AuthRequest) {
    return this.orgs.update(orgId, dto, actor(req));
  }

  @Delete('organizations/current')
  @RequireOrgRoles('OWNER')
  @ApiOperation({ summary: 'Soft-delete the current organization (owner only; requires name confirmation)' })
  remove(@OrgId() orgId: string, @Body() body: { confirmName?: string }, @Req() req: AuthRequest) {
    return this.orgs.remove(orgId, typeof body?.confirmName === 'string' ? body.confirmName.trim() : '', actor(req));
  }

  // --- Settings -------------------------------------------------------------

  @Get('settings')
  @RequirePermissions(PERMISSIONS.SETTINGS_READ)
  @ApiOperation({ summary: 'Get organization settings' })
  getSettings(@OrgId() orgId: string) {
    return this.orgs.getSettings(orgId);
  }

  @Patch('settings')
  @RequirePermissions(PERMISSIONS.SETTINGS_UPDATE)
  @ApiOperation({ summary: 'Update organization settings' })
  updateSettings(@OrgId() orgId: string, @Body() dto: UpdateSettingsDto, @Req() req: AuthRequest) {
    return this.orgs.updateSettings(orgId, dto, actor(req));
  }

  // --- Members --------------------------------------------------------------

  @Get('members')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  @ApiOperation({ summary: 'List organization members' })
  listMembers(@OrgId() orgId: string) {
    return this.orgs.listMembers(orgId);
  }

  @Get('members/invitations')
  @RequirePermissions(PERMISSIONS.MEMBERS_READ)
  @ApiOperation({ summary: 'List invitations' })
  listInvitations(@OrgId() orgId: string) {
    return this.orgs.listInvitations(orgId);
  }

  @Post('members/invitations')
  @RequirePermissions(PERMISSIONS.MEMBERS_INVITE)
  @ApiOperation({ summary: 'Invite a member by email' })
  invite(@OrgId() orgId: string, @Body() dto: InviteMemberDto, @Req() req: AuthRequest) {
    return this.orgs.invite(orgId, dto, actor(req));
  }

  @Delete('members/invitations/:id')
  @RequirePermissions(PERMISSIONS.MEMBERS_INVITE)
  @ApiOperation({ summary: 'Revoke a pending invitation' })
  revokeInvitation(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.orgs.revokeInvitation(orgId, id, actor(req));
  }

  @HttpCode(200)
  @Post('invitations/accept')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Accept an invitation for the signed-in user' })
  accept(@Body() dto: AcceptInvitationDto, @Req() req: AuthRequest) {
    return this.orgs.acceptInvitation(dto.token, actor(req));
  }

  @Patch('members/:id')
  @RequirePermissions(PERMISSIONS.MEMBERS_UPDATE)
  @ApiOperation({ summary: 'Change a member role or status' })
  updateMember(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateMemberDto, @Req() req: AuthRequest) {
    return this.orgs.updateMember(orgId, id, dto, actor(req));
  }

  @Delete('members/:id')
  @RequirePermissions(PERMISSIONS.MEMBERS_REMOVE)
  @ApiOperation({ summary: 'Remove a member from the organization' })
  removeMember(@OrgId() orgId: string, @Param('id', new ParseUUIDPipe()) id: string, @Req() req: AuthRequest) {
    return this.orgs.removeMember(orgId, id, actor(req));
  }
}
