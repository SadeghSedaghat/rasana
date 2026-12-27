import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, Min, Max, MinLength } from 'class-validator';
import { CURRENCIES } from '@rasana/shared';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateOrganizationDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, { message: 'Slug may only contain lowercase letters, numbers and hyphens' })
  @MinLength(2)
  @MaxLength(60)
  slug?: string;
}

export class UpdateOrganizationDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsIn(CURRENCIES as unknown as string[])
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  timezone?: string;

  @IsOptional()
  @IsIn(['fa', 'en'])
  locale?: string;
}

export class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  timezone?: string;

  @IsOptional()
  @IsIn(['fa', 'en'])
  locale?: string;

  @IsOptional()
  @IsIn(CURRENCIES as unknown as string[])
  currency?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  lowStockThreshold?: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9-]{1,10}$/, { message: 'Order prefix must be 1-10 uppercase letters, digits or hyphens' })
  orderPrefix?: string;

  @IsOptional()
  @IsBoolean()
  notifyOnNewOrder?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyOnLowStock?: boolean;

  @IsOptional()
  @IsBoolean()
  notifyOnSyncFailure?: boolean;
}

export class InviteMemberDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsString()
  @MaxLength(254)
  @Matches(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, { message: 'A valid email address is required' })
  email: string;

  @IsIn(['ADMIN', 'MANAGER', 'OPERATOR', 'VIEWER'], { message: 'Role must be ADMIN, MANAGER, OPERATOR or VIEWER' })
  role: 'ADMIN' | 'MANAGER' | 'OPERATOR' | 'VIEWER';
}

export class UpdateMemberDto {
  @IsOptional()
  @IsIn(['ADMIN', 'MANAGER', 'OPERATOR', 'VIEWER'])
  role?: 'ADMIN' | 'MANAGER' | 'OPERATOR' | 'VIEWER';

  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status?: 'ACTIVE' | 'SUSPENDED';
}

export class AcceptInvitationDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  token: string;
}

