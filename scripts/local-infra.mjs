#!/usr/bin/env node
/**
 * Helper for machines WITHOUT Docker: starts the portable PostgreSQL and Redis binaries from .local-infra/
 * (or prints instructions if they are missing). Usage:
 *   node scripts/local-infra.mjs start|stop|status
 * It never downloads anything; it only manages processes that already exist under .local-infra/.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const pgDir = join(root, '.local-infra', 'pg', 'pgsql', 'bin');
const pgData = join(root, '.local-infra', 'pgdata');
const pgLog = join(root, '.local-infra', 'pg.log');
const redisDir = join(root, '.local-infra', 'redis');
const win = process.platform === 'win32';
const exe = (name) => join(pgDir, win ? `${name}.exe` : name);

function findRedis() {
  if (!existsSync(redisDir)) return null;
  for (const entry of ['Redis-8.12.2-Windows-x64-msys2', '.']) {
    const candidate = join(redisDir, entry, win ? 'redis-server.exe' : 'redis-server');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

const cmd = process.argv[2] ?? 'status';
if (cmd === 'start') {
  if (!existsSync(exe('pg_ctl'))) {
    console.log('Portable PostgreSQL not found under .local-infra/pg. Install PostgreSQL 16 and Redis 7, or use Docker Compose.');
    process.exit(1);
  }
  if (existsSync(join(pgData, 'postmaster.pid'))) {
    try { process.kill(Number(readFileSync(join(pgData, 'postmaster.pid'), 'utf8').split('\n')[0]), 0); console.log('PostgreSQL already running'); } catch { console.log('Removing stale postmaster.pid'); rmSync(join(pgData, 'postmaster.pid'), { force: true }); }
  }
  try { execFileSync(exe('pg_ctl'), ['-D', pgData, '-l', pgLog, '-o', '-p 5433', 'start'], { stdio: 'ignore' }); console.log('PostgreSQL started on 127.0.0.1:5433'); } catch { console.log('PostgreSQL start returned non-zero — see .local-infra/pg.log'); }
  const redis = findRedis();
  if (redis) { const child = spawn(redis, ['--port', '6379', '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { detached: true, stdio: 'ignore' }); child.unref(); console.log('Redis started on 127.0.0.1:6379'); } else console.log('Redis binary not found under .local-infra/redis');
} else if (cmd === 'stop') {
  try { execFileSync(exe('pg_ctl'), ['-D', pgData, 'stop', '-m', 'fast'], { stdio: 'ignore' }); console.log('PostgreSQL stopped'); } catch { console.log('PostgreSQL was not running'); }
  console.log('Stop Redis with: redis-cli -p 6379 shutdown');
} else {
  console.log('Usage: node scripts/local-infra.mjs start|stop|status');
}
