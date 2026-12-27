import { Global, Module } from '@nestjs/common';
import { RedisService, REDIS } from './redis.service';

@Global()
@Module({
  providers: [RedisService, { provide: REDIS, useFactory: (r: RedisService) => r.client, inject: [RedisService] }],
  exports: [RedisService, REDIS],
})
export class RedisModule {}
