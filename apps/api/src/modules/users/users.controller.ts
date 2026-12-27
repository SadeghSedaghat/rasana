import { Body, Controller, Get, HttpCode, Patch, Post, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { AuthRequest, CurrentUser } from '../../common/decorators/auth.decorators';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AppException } from '../../common/utils/app-exception';
import { clientIp, userAgent } from '../../common/utils/request';
import { AuthService } from '../auth/auth.service';
import { UploadsService } from '../uploads/uploads.service';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class UpdateProfileDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsIn(['fa', 'en'])
  locale?: 'fa' | 'en';
}

export class AvatarUploadDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  alt?: string;
}

@ApiTags('Profile')
@ApiBearerAuth()
@Controller('profile')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    private readonly uploads: UploadsService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get the signed-in user profile' })
  async get(@CurrentUser() user: { id: string }) {
    return this.auth.getMe(user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Update name and locale' })
  async update(@CurrentUser() user: { id: string; email: string }, @Body() dto: UpdateProfileDto, @Req() req: AuthRequest) {
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { ...(dto.name !== undefined ? { name: dto.name } : {}), ...(dto.locale !== undefined ? { locale: dto.locale } : {}) },
      select: { id: true, email: true, name: true, locale: true, avatarUrl: true, emailVerifiedAt: true, createdAt: true },
    });
    await this.audit.record({ actorUserId: user.id, actorEmail: user.email, action: 'profile.updated', entityType: 'User', entityId: user.id, metadata: { fields: Object.keys(dto) }, ip: clientIp(req), userAgent: userAgent(req) });
    return { ...updated, emailVerified: !!updated.emailVerifiedAt };
  }

  @Post('avatar')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 2 * 1024 * 1024, files: 1 } }))
  @ApiOperation({ summary: 'Upload an avatar image' })
  async avatar(@CurrentUser() user: { id: string; email: string }, @UploadedFile() file: Express.Multer.File, @Req() req: AuthRequest) {
    const saved = await this.uploads.saveProductImage(file);
    const updated = await this.prisma.user.update({ where: { id: user.id }, data: { avatarUrl: saved.url }, select: { id: true, avatarUrl: true } });
    await this.audit.record({ actorUserId: user.id, actorEmail: user.email, action: 'profile.avatar_updated', entityType: 'User', entityId: user.id, ip: clientIp(req), userAgent: userAgent(req) });
    return updated;
  }
}

void AppException;
