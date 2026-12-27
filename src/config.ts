import { config } from 'dotenv';
config({ path: ['.env.local', '.env'], quiet: true });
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

function postgresUrl(key: 'DATABASE_URL' | 'DATABASE_URL_UNPOOLED', raw: string) {
  // A dashboard can preserve dotenv's surrounding quotes as literal characters.
  let value = raw.trim();
  const quote = value[0];
  if ((quote === '"' || quote === "'") && value.endsWith(quote)) {
    value = value.slice(1, -1).trim();
  }
  // URL.parse returns null instead of throwing a TypeError with the password in .input.
  // Reject embedded newlines before URL parsing silently joins two pasted env lines.
  const url = /[\r\n\t]|["']$/.test(value) ? null : URL.parse(value);
  if (!url?.hostname || (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:')) {
    throw new Error(key + ' must contain a single PostgreSQL URL. Paste only the connection string.');
  }
  return url;
}

// Neon uses transaction pooling for queries. Migrations and LISTEN need a
// session on the same origin database. Local Postgres can use one URL for both.
export function databaseUrls(url: string, unpooled?: string) {
  const app = postgresUrl('DATABASE_URL', url);
  const direct = unpooled ? postgresUrl('DATABASE_URL_UNPOOLED', unpooled) : app;
  if (direct.hostname.includes('-pooler.')) {
    throw new Error('Set DATABASE_URL_UNPOOLED to the direct Neon connection string.');
  }
  if (
    app.hostname.endsWith('.neon.tech') &&
    (app.hostname.replace('-pooler.', '.') !== direct.hostname || app.pathname !== direct.pathname)
  ) {
    throw new Error('Both Neon URLs must target the same endpoint and database.');
  }
  // Keep certificate and hostname verification explicit across pg driver upgrades.
  for (const endpoint of [app, direct]) {
    if (endpoint.hostname.endsWith('.neon.tech')) endpoint.searchParams.set('sslmode', 'verify-full');
  }
  return { url: app.href, directUrl: direct.href };
}
export function settings() {
  const urls = databaseUrls(required('DATABASE_URL'), process.env.DATABASE_URL_UNPOOLED);
  return {
    ...urls,
    jwt: required('JWT_SECRET', 32),
    webhook: required('WEBHOOK_SECRET', 12),
    eval: process.env.ENABLE_EVAL === 'true',
    demo: process.env.ENABLE_DEMO === 'true',
    host: process.env.HOST || '0.0.0.0',
    port: integer('PORT', 3000, 65535),
    workers: integer('WORKERS', 3, 12),
    parkIdleWorkers:
      process.env.PARK_IDLE_WORKERS === undefined
        ? new URL(urls.url).hostname.endsWith('.neon.tech')
        : process.env.PARK_IDLE_WORKERS === 'true',
    poolSize: integer('POOL_SIZE', 20, 100),
    proxyHops: process.env.TRUST_PROXY_HOPS === '1' ? 1 : 0,
  };
}
export type Config = ReturnType<typeof settings>;
export const EVAL_FLEET = '00000000-0000-4000-8000-000000000001';
