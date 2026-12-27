import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import IORedis from 'ioredis';
import { APP_ENV, AppEnv } from '../config/env';

export const REDIS = Symbol('REDIS');

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: IORedis;

  constructor(@Inject(APP_ENV) env: AppEnv) {
    this.client = new IORedis(env.redisUrl, { maxRetriesPerRequest: 3, lazyConnect: false, enableOfflineQueue: true });
    this.client.on('error', () => {
      /* errors are surfaced on command failure; avoid unhandled error events crashing the process */
    });
  }

  /** Creates a dedicated connection (BullMQ requires maxRetriesPerRequest: null). */
  duplicateForQueue(): IORedis {
    const conn = this.client.duplicate({ maxRetriesPerRequest: null });
    conn.on('error', () => undefined);
    return conn;
  }

  async onModuleDestroy(): Promise<void> {
    await this.client.quit().catch(() => this.client.disconnect());
  }
}
