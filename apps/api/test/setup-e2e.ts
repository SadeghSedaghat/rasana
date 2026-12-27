import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { testEnv } from './env';

/**
 * Global e2e setup (runs once per test file before the suite):
 * applies migrations to the dedicated test database and seeds roles/permissions.
 */
beforeAll(async () => {
  const env = testEnv();
  process.env.DATABASE_URL = env.DATABASE_URL;
  const sharedDir = resolve(__dirname, '../../../packages/shared');
  const prismaBin = resolve(sharedDir, 'node_modules/.bin', process.platform === 'win32' ? 'prisma.cmd' : 'prisma');
  if (!existsSync(prismaBin)) throw new Error(`Prisma CLI not found at ${prismaBin}`);
  execSync(`"${prismaBin}" migrate deploy`, { cwd: sharedDir, env: { ...process.env, DATABASE_URL: env.DATABASE_URL }, stdio: 'pipe' });
  const seedScript = resolve(sharedDir, 'prisma/seed.ts');
  const tsxBin = resolve(sharedDir, 'node_modules/.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
  execSync(`"${tsxBin}" "${seedScript}"`, { cwd: sharedDir, env: { ...process.env, DATABASE_URL: env.DATABASE_URL, SEED_DEMO: 'false' }, stdio: 'pipe' });
});

afterAll(async () => {
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  await prisma.$disconnect();
});
