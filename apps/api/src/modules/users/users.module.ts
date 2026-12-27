import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { UploadsModule } from '../uploads/uploads.module';
import { UsersController } from './users.controller';

@Module({ imports: [AuthModule, UploadsModule], controllers: [UsersController] })
export class UsersModule {}
