import { Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { CurrentUser, OrgId } from '../../common/decorators/auth.decorators';
import { PaginationQueryDto } from '../../common/dto/common.dto';
import { NotificationsService } from './notifications.service';

class NotificationQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsIn(['true', 'false'])
  unread?: string;

  @IsOptional()
  type?: string;
}

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'List notifications for the signed-in member (own + organization-wide)' })
  list(@OrgId() orgId: string, @CurrentUser() user: { id: string }, @Query() query: NotificationQueryDto) {
    return this.notifications.list(orgId, user.id, query);
  }

  @Post('read-all')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark all notifications as read' })
  markAll(@OrgId() orgId: string, @CurrentUser() user: { id: string }) {
    return this.notifications.markAllRead(orgId, user.id);
  }

  @Post(':id/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark a notification as read' })
  markRead(@OrgId() orgId: string, @CurrentUser() user: { id: string }, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.notifications.markRead(orgId, user.id, id);
  }
}
