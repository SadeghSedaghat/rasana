import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { APP_ENV, AppEnv } from '../../common/config/env';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../common/prisma/prisma.service';
import { QueueService } from '../../common/queue/queue.service';
import { RedisService } from '../../common/redis/redis.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queue: QueueService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Public()
  @Get()
  async health() {
    const started = Date.now();
    let db = false;
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      db = true;
    } catch {
      db = false;
    }
    let redisOk = false;
    try {
      redisOk = (await this.redis.client.ping()) === 'PONG';
    } catch {
      redisOk = false;
    }
    return { status: db && redisOk ? 'ok' : 'degraded', service: 'rasana-api', version: '1.0.0', checks: { database: db, redis: redisOk }, uptimeSeconds: Math.round(process.uptime()), latencyMs: Date.now() - started, timestamp: new Date().toISOString() };
  }

  @Public()
  @Get('ready')
  async ready() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      await this.redis.client.ping();
      return { status: 'ready' };
    } catch {
      return { status: 'not_ready' };
    }
  }

  @Public()
  @Get('queues')
  async queues() {
    return { status: 'ok', queue: await this.queue.queueHealth(), environment: this.env.nodeEnv };
  }
}
