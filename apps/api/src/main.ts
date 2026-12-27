import 'reflect-metadata';
import * as dotenv from 'dotenv';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
// Load apps/api/.env when present (real environment variables always win).
const envFile = resolve(process.cwd(), '.env');
if (existsSync(envFile)) dotenv.config({ path: envFile });
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { AppModule } from './app.module';
import { appEnv, configureApp } from './app.setup';

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  // Fail fast on missing/invalid configuration (throws before the server starts listening).
  const app = await NestFactory.create(AppModule, { bufferLogs: false });
  const env = appEnv(app);
  configureApp(app, env);
  app.enableShutdownHooks();

  await app.listen(env.port, '0.0.0.0');
  logger.log(`Rasana API listening on http://localhost:${env.port}/api/v1 (env=${env.nodeEnv})`);
  if (env.swaggerEnabled) logger.log(`OpenAPI docs: http://localhost:${env.port}/api/docs`);

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.log(`${signal} received — shutting down gracefully`);
    // Nest's shutdown hooks close HTTP server, Prisma, Redis and BullMQ queues (onModuleDestroy).
    await app.close().catch((err) => logger.error(`Error during shutdown: ${(err as Error).message}`));
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

bootstrap().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('API failed to start:', err instanceof Error ? err.message : err);
  process.exit(1);
});
