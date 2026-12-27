import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomToken, sha256Hex, slugify, ROLE_RANK, RoleName } from '@rasana/shared';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { AuditService } from '../../common/audit/audit.service';
import { MailService } from '../../common/mail/mail.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/utils/app-exception';
import { CreateOrganizationDto, InviteMemberDto, UpdateMemberDto, UpdateOrganizationDto, UpdateSettingsDto } from './dto/organization.dto';

export interface ActorMeta {
  userId: string;
  email: string;
  ip?: string | null;
  userAgent?: string | null;
}

export interface OrgSettings {
  timezone: string;
  locale: string;
  currency: string;
  lowStockThreshold: number;
  orderPrefix: string;
  notifyOnNewOrder: boolean;
  notifyOnLowStock: boolean;
  notifyOnSyncFailure: boolean;
}

const INVITATION_TTL_DAYS = 7;

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  // -------------------------------------------------------------------------
  // Organizations
  // -------------------------------------------------------------------------

  async listForUser(userId: string) {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId, status: 'ACTIVE', deletedAt: null, organization: { deletedAt: null } },
      orderBy: { createdAt: 'asc' },
      include: {
        role: { select: { name: true } },
        organization: { select: { id: true, name: true, slug: true, description: true, currency: true, locale: true, timezone: true, createdAt: true, _count: { select: { members: { where: { status: 'ACTIVE', deletedAt: null } } } } } },
      },
    });
    return memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      description: m.organization.description,
      currency: m.organization.currency,
      locale: m.organization.locale,
      timezone: m.organization.timezone,
      createdAt: m.organization.createdAt,
      role: m.role.name,
      memberCount: m.organization._count.members,
      membershipId: m.id,
    }));
  }

  async create(dto: CreateOrganizationDto, actor: ActorMeta) {
    const ownerRole = await this.prisma.role.findUnique({ where: { name: 'OWNER' } });
    if (!ownerRole) throw new AppException('SYSTEM_NOT_READY', 'Roles have not been seeded', 503);

    let slug = dto.slug || slugify(dto.name) || `org-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)}`;
    if (slug.length < 2) slug = `org-${randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6)}`;
    // Ensure uniqueness without leaking other organizations' slugs: append a random suffix on collision.
    const taken = await this.prisma.organization.findUnique({ where: { slug }, select: { id: true } });
    if (taken) {
      if (dto.slug) throw AppException.conflict('SLUG_TAKEN', 'This slug is already in use');
      slug = `${slug}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)}`;
    }

    const org = await this.prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: {
          name: dto.name,
          slug,
          description: dto.description ?? null,
          members: { create: { userId: actor.userId, roleId: ownerRole.id } },
        },
      });
      // Default settings row stored in JSON; typed defaults applied on read.
      await tx.organization.update({ where: { id: created.id }, data: { settings: { ...defaultSettings() } } });
      return created;
    });

    await this.audit.record({ organizationId: org.id, actorUserId: actor.userId, actorEmail: actor.email, action: 'organization.created', entityType: 'Organization', entityId: org.id, metadata: { name: org.name }, ip: actor.ip, userAgent: actor.userAgent });
    return { id: org.id, name: org.name, slug: org.slug, description: org.description, role: 'OWNER', createdAt: org.createdAt };
  }

  async get(organizationId: string) {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true, name: true, slug: true, description: true, currency: true, locale: true, timezone: true, createdAt: true, updatedAt: true, _count: { select: { members: { where: { status: 'ACTIVE', deletedAt: null } }, products: { where: { deletedAt: null } }, orders: true, customers: { where: { deletedAt: null } } } } },
    });
    if (!org) throw AppException.notFound('ORGANIZATION_NOT_FOUND', 'Organization not found');
    return { ...org, counts: { members: org._count.members, products: org._count.products, orders: org._count.orders, customers: org._count.customers }, _count: undefined };
  }

  async update(organizationId: string, dto: UpdateOrganizationDto, actor: ActorMeta) {
    const org = await this.prisma.organization.update({
      where: { id: organizationId },
      data: { name: dto.name, description: dto.description, currency: dto.currency, timezone: dto.timezone, locale: dto.locale },
      select: { id: true, name: true, slug: true, description: true, currency: true, locale: true, timezone: true, updatedAt: true },
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'organization.updated', entityType: 'Organization', entityId: organizationId, metadata: { changes: Object.keys(dto) }, ip: actor.ip, userAgent: actor.userAgent });
    return org;
  }

  async remove(organizationId: string, confirmName: string, actor: ActorMeta) {
    const org = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null } });
    if (!org) throw AppException.notFound('ORGANIZATION_NOT_FOUND', 'Organization not found');
    if (org.name !== confirmName) throw AppException.badRequest('CONFIRMATION_MISMATCH', 'Organization name confirmation does not match');
    await this.prisma.organization.update({ where: { id: organizationId }, data: { deletedAt: new Date() } });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'organization.deleted', entityType: 'Organization', entityId: organizationId, metadata: { name: org.name }, ip: actor.ip, userAgent: actor.userAgent });
    return { deleted: true };
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  async getSettings(organizationId: string): Promise<OrgSettings> {
    const org = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null }, select: { settings: true, timezone: true, locale: true, currency: true } });
    if (!org) throw AppException.notFound('ORGANIZATION_NOT_FOUND', 'Organization not found');
    return { ...defaultSettings(org.timezone, org.locale, org.currency), ...(typeof org.settings === 'object' && org.settings ? (org.settings as Partial<OrgSettings>) : {}) };
  }

  async updateSettings(organizationId: string, dto: UpdateSettingsDto, actor: ActorMeta): Promise<OrgSettings> {
    const current = await this.getSettings(organizationId);
    const next: OrgSettings = { ...current, ...stripUndefined(dto) };
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: next as unknown as Prisma.InputJsonValue, timezone: next.timezone, locale: next.locale, currency: next.currency },
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'settings.updated', entityType: 'Organization', entityId: organizationId, metadata: { changes: Object.keys(dto) }, ip: actor.ip, userAgent: actor.userAgent });
    return next;
  }

  // -------------------------------------------------------------------------
  // Members
  // -------------------------------------------------------------------------

  async listMembers(organizationId: string) {
    const rows = await this.prisma.organizationMember.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      include: { user: { select: { id: true, name: true, email: true, avatarUrl: true, lastLoginAt: true, emailVerifiedAt: true } }, role: { select: { name: true } } },
    });
    return rows.map((m) => ({ id: m.id, userId: m.userId, name: m.user.name, email: m.user.email, avatarUrl: m.user.avatarUrl, role: m.role.name, status: m.status, joinedAt: m.joinedAt, lastLoginAt: m.user.lastLoginAt, emailVerified: !!m.user.emailVerifiedAt }));
  }

  async listInvitations(organizationId: string) {
    const rows = await this.prisma.organizationInvitation.findMany({ where: { organizationId }, orderBy: { createdAt: 'desc' }, take: 50, include: { role: { select: { name: true } }, invitedBy: { select: { name: true } } } });
    return rows.map((i) => ({ id: i.id, email: i.email, role: i.role.name, status: i.status === 'PENDING' && i.expiresAt < new Date() ? 'EXPIRED' : i.status, invitedBy: i.invitedBy.name, expiresAt: i.expiresAt, createdAt: i.createdAt }));
  }

  async invite(organizationId: string, dto: InviteMemberDto, actor: ActorMeta) {
    const org = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null } });
    if (!org) throw AppException.notFound('ORGANIZATION_NOT_FOUND', 'Organization not found');
    await this.assertCanAssignRole(organizationId, actor.userId, dto.role);

    const existingUser = await this.prisma.user.findUnique({ where: { email: dto.email }, select: { id: true } });
    if (existingUser) {
      const member = await this.prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId: existingUser.id } } });
      if (member && !member.deletedAt && member.status === 'ACTIVE') throw AppException.conflict('ALREADY_MEMBER', 'This user is already a member of the organization');
    }
    const role = await this.prisma.role.findUniqueOrThrow({ where: { name: dto.role } });
    // Revoke any previous pending invitation for the same email.
    await this.prisma.organizationInvitation.updateMany({ where: { organizationId, email: dto.email, status: 'PENDING' }, data: { status: 'REVOKED' } });
    const token = randomToken(32);
    const invitation = await this.prisma.organizationInvitation.create({
      data: { organizationId, email: dto.email, roleId: role.id, tokenHash: sha256Hex(token), invitedById: actor.userId, expiresAt: new Date(Date.now() + INVITATION_TTL_DAYS * 24 * 3600 * 1000) },
    });
    const link = `${this.env.appUrl}/accept-invitation?token=${encodeURIComponent(token)}`;
    await this.mail.send({
      to: dto.email,
      subject: `دعوتنامه عضویت در ${org.name} — رسانا`,
      text: `شما به سازمان ${org.name} با نقش ${dto.role} دعوت شدهاید.\nبرای پذیرش دعوت این لینک را باز کنید:\n${link}\n\nاین دعوتنامه ${INVITATION_TTL_DAYS} روز اعتبار دارد.`,
      meta: { link, token },
    });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'member.invited', entityType: 'OrganizationInvitation', entityId: invitation.id, metadata: { email: dto.email, role: dto.role }, ip: actor.ip, userAgent: actor.userAgent });
    return { id: invitation.id, email: dto.email, role: dto.role, status: 'PENDING', expiresAt: invitation.expiresAt, ...(this.env.exposeDevTokens ? { invitationToken: token } : {}) };
  }

  async revokeInvitation(organizationId: string, invitationId: string, actor: ActorMeta) {
    const inv = await this.prisma.organizationInvitation.findFirst({ where: { id: invitationId, organizationId } });
    if (!inv) throw AppException.notFound('INVITATION_NOT_FOUND', 'Invitation not found');
    if (inv.status !== 'PENDING') throw AppException.badRequest('INVITATION_NOT_PENDING', 'Only pending invitations can be revoked');
    await this.prisma.organizationInvitation.update({ where: { id: inv.id }, data: { status: 'REVOKED' } });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'member.invitation_revoked', entityType: 'OrganizationInvitation', entityId: inv.id, metadata: { email: inv.email }, ip: actor.ip, userAgent: actor.userAgent });
    return { revoked: true };
  }

  async acceptInvitation(token: string, actor: ActorMeta) {
    const tokenHash = sha256Hex(token);
    const inv = await this.prisma.organizationInvitation.findUnique({ where: { tokenHash }, include: { organization: true, role: true } });
    if (!inv || inv.status !== 'PENDING' || inv.expiresAt < new Date() || inv.organization.deletedAt) {
      throw AppException.badRequest('INVALID_INVITATION', 'Invitation is invalid or has expired');
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.userId } });
    if (user.email.toLowerCase() !== inv.email.toLowerCase()) {
      throw AppException.forbidden('INVITATION_EMAIL_MISMATCH', 'This invitation was issued to a different email address');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.organizationInvitation.update({ where: { id: inv.id }, data: { status: 'ACCEPTED', acceptedAt: new Date() } });
      const existing = await tx.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: inv.organizationId, userId: user.id } } });
      if (existing) {
        await tx.organizationMember.update({ where: { id: existing.id }, data: { roleId: inv.roleId, status: 'ACTIVE', deletedAt: null, invitedById: inv.invitedById } });
      } else {
        await tx.organizationMember.create({ data: { organizationId: inv.organizationId, userId: user.id, roleId: inv.roleId, invitedById: inv.invitedById } });
      }
    });
    await this.audit.record({ organizationId: inv.organizationId, actorUserId: user.id, actorEmail: user.email, action: 'member.invitation_accepted', entityType: 'OrganizationInvitation', entityId: inv.id, metadata: { role: inv.role.name }, ip: actor.ip, userAgent: actor.userAgent });
    return { organizationId: inv.organizationId, organizationName: inv.organization.name, role: inv.role.name };
  }

  async updateMember(organizationId: string, membershipId: string, dto: UpdateMemberDto, actor: ActorMeta) {
    const target = await this.prisma.organizationMember.findFirst({ where: { id: membershipId, organizationId, deletedAt: null }, include: { role: true, user: { select: { email: true } } } });
    if (!target) throw AppException.notFound('MEMBER_NOT_FOUND', 'Member not found');
    const actorMember = await this.prisma.organizationMember.findFirst({ where: { organizationId, userId: actor.userId, deletedAt: null }, include: { role: true } });
    if (!actorMember) throw AppException.forbidden();
    if (target.role.name === 'OWNER') throw AppException.forbidden('OWNER_PROTECTED', 'The organization owner cannot be modified');
    if (dto.role && ROLE_RANK[dto.role as RoleName] > ROLE_RANK[actorMember.role.name as RoleName]) {
      throw AppException.forbidden('PRIVILEGE_ESCALATION', 'You cannot assign a role higher than your own');
    }
    if (dto.role && ROLE_RANK[target.role.name as RoleName] >= ROLE_RANK[actorMember.role.name as RoleName] && target.userId !== actor.userId) {
      throw AppException.forbidden('INSUFFICIENT_RANK', 'You cannot modify a member with an equal or higher role');
    }
    const data: Prisma.OrganizationMemberUpdateInput = {};
    if (dto.status) {
      if (target.userId === actor.userId && dto.status === 'SUSPENDED') throw AppException.badRequest('CANNOT_SUSPEND_SELF', 'You cannot suspend yourself');
      data.status = dto.status;
    }
    if (dto.role) data.role = { connect: { name: dto.role } };
    const updated = await this.prisma.organizationMember.update({ where: { id: target.id }, data, include: { role: true } });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'member.updated', entityType: 'OrganizationMember', entityId: target.id, metadata: { email: target.user.email, role: dto.role, status: dto.status }, ip: actor.ip, userAgent: actor.userAgent });
    return { id: updated.id, role: updated.role.name, status: updated.status };
  }

  async removeMember(organizationId: string, membershipId: string, actor: ActorMeta) {
    const target = await this.prisma.organizationMember.findFirst({ where: { id: membershipId, organizationId, deletedAt: null }, include: { role: true, user: { select: { email: true } } } });
    if (!target) throw AppException.notFound('MEMBER_NOT_FOUND', 'Member not found');
    if (target.role.name === 'OWNER') throw AppException.forbidden('OWNER_PROTECTED', 'The organization owner cannot be removed');
    const actorMember = await this.prisma.organizationMember.findFirst({ where: { organizationId, userId: actor.userId, deletedAt: null }, include: { role: true } });
    if (!actorMember) throw AppException.forbidden();
    if (target.userId !== actor.userId && ROLE_RANK[target.role.name as RoleName] >= ROLE_RANK[actorMember.role.name as RoleName]) {
      throw AppException.forbidden('INSUFFICIENT_RANK', 'You cannot remove a member with an equal or higher role');
    }
    await this.prisma.organizationMember.update({ where: { id: target.id }, data: { deletedAt: new Date(), status: 'SUSPENDED' } });
    await this.audit.record({ organizationId, actorUserId: actor.userId, actorEmail: actor.email, action: 'member.removed', entityType: 'OrganizationMember', entityId: target.id, metadata: { email: target.user.email }, ip: actor.ip, userAgent: actor.userAgent });
    return { removed: true };
  }

  private async assertCanAssignRole(organizationId: string, actorUserId: string, role: RoleName): Promise<void> {
    const actorMember = await this.prisma.organizationMember.findFirst({ where: { organizationId, userId: actorUserId, deletedAt: null }, include: { role: true } });
    if (!actorMember) throw AppException.forbidden();
    if (ROLE_RANK[role] > ROLE_RANK[actorMember.role.name as RoleName]) {
      throw AppException.forbidden('PRIVILEGE_ESCALATION', 'You cannot assign a role higher than your own');
    }
  }
}

export function defaultSettings(timezone = 'Asia/Tehran', locale = 'fa', currency = 'IRT'): OrgSettings {
  return { timezone, locale, currency, lowStockThreshold: 5, orderPrefix: 'RSN', notifyOnNewOrder: true, notifyOnLowStock: true, notifyOnSyncFailure: true };
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}
