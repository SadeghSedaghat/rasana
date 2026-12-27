/**
 * Membership endpoints live in OrganizationsController (/members, /members/invitations, /invitations/accept)
 * because they share the OrganizationsService domain logic. This module is a thin alias kept so the
 * documented module list maps 1:1 to folders; it adds no providers of its own.
 */
import { Module } from '@nestjs/common';
import { OrganizationsModule } from '../organizations/organizations.module';

@Module({ imports: [OrganizationsModule] })
export class MembersModule {}
