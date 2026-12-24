import { config } from 'dotenv';
config({ quiet: true });
function required(key: string, min = 1) {
  const value = process.env[key];
  if (!value || value.length < min)
    throw new Error(key + ' must contain at least ' + min + ' characters');
  return value;
}
function integer(key: string, fallback: number, max: number) {
  const n = Number(process.env[key] ?? fallback);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error('Invalid ' + key);
  return n;
}
export function settings() {
  return {
    url: required('DATABASE_URL'),
    jwt: required('JWT_SECRET', 32),
    webhook: required('WEBHOOK_SECRET', 12),
    eval: process.env.ENABLE_EVAL === 'true',
    demo: process.env.ENABLE_DEMO === 'true',
    host: process.env.HOST || '0.0.0.0',
    port: integer('PORT', 3000, 65535),
    workers: integer('WORKERS', 3, 12),
    parkIdleWorkers: process.env.PARK_IDLE_WORKERS === 'true',
    poolSize: integer('POOL_SIZE', 20, 100),
    proxyHops: process.env.TRUST_PROXY_HOPS === '1' ? 1 : 0,
  };
}
export type Config = ReturnType<typeof settings>;
export const EVAL_FLEET = '00000000-0000-4000-8000-000000000001';
