import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from 'dotenv';
import { signPayment } from '../src/payments.js';
import assert from 'node:assert/strict';
config({ quiet: true });

const base = process.env.BASE_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 3000);
const secret = process.env.WEBHOOK_SECRET;
if (!secret) throw Error('WEBHOOK_SECRET is required');
const N = Number(process.env.ORDERS ?? 200);
const riderCount = Number(process.env.RIDERS ?? 100);
assert(
  Number.isInteger(N) &&
    N > 0 &&
    N <= 1000 &&
    Number.isInteger(riderCount) &&
    riderCount > 0 &&
    riderCount <= 500,
);
type Account = { id: string; token: string; capacity: number };
const start = Date.now();
let requests = 0,
  pings = 0,
  peak = 0,
  duplicatesRejected = 0;
const readyAt = new Map<string, number>(),
  assigned = new Map<string, string>();
const delivered = new Set<string>(),
  latencies: number[] = [];
const active = new Map<string, number>();
const near = {
  lat: Number(process.env.SIM_LAT ?? 12.9716),
  lng: Number(process.env.SIM_LNG ?? 77.5946),
};
async function call(
  path: string,
  account?: Account,
  body?: unknown,
  headers: Record<string, string> = {},
  method = body ? 'POST' : 'GET',
  expectedConflict = false,
) {
  requests++;
  const res = await fetch(base + '/api/' + path, {
    method,
    headers: {
      ...(account ? { authorization: 'Bearer ' + account.token } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(12000),
  });
  const data = (await res.json()) as any;
  if (!res.ok && !(expectedConflict && res.status === 409))
    throw Error(path + ' ' + res.status + ' ' + JSON.stringify(data.error));
  return { ok: res.ok, data };
}
async function parallel<T>(items: T[], workers: number, run: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (next < items.length) {
        const i = next++;
        await run(items[i], i);
      }
    }),
  );
}
const { data: actors } = await call('eval/actors', undefined, {
  riders: riderCount,
  restaurants: 10,
  customers: N,
  near,
  rider_capacity: 2,
});
const riders: Account[] = actors.riders;
const customers: Account[] = actors.customers;
const shops: Account[] = actors.restaurants;
const byOrder = new Map<string, Account>();
const move = (r: Account, id: string, status: string) => call('orders/' + id + '/status', r, { status });
async function position(r: Account, i: number) {
  const angle = i * 2.39 + (Date.now() - start) / 18000;
  const delta = 0.001 + (i % 13) * 0.0005;
  await call('riders/' + r.id + '/location', r, {
    lat: near.lat + delta * Math.cos(angle),
    lng: near.lng + delta * Math.sin(angle),
  });
  pings++;
}
async function place(c: Account, i: number) {
  const shop = shops[i % shops.length];
  const { data: order } = await call(
    'orders',
    c,
    {
      restaurant_id: shop.id,
      items: [{ name: 'Dosa', quantity: 2, unit_price: 95 }],
      delivery_location: { lat: near.lat + (i % 11) * 0.001, lng: near.lng + (i % 7) * 0.001 },
    },
    { 'Idempotency-Key': randomUUID() },
  );
  byOrder.set(order.id, c);
  const raw = JSON.stringify({
    id: randomUUID(),
    type: 'payment.succeeded',
    data: { order_id: order.id, amount: order.total },
  });
  await call('payments/webhook', undefined, raw, { 'x-signature': signPayment(secret!, raw) });
  await move(shop, order.id, 'ACCEPTED');
  readyAt.set(order.id, Date.now());
  await move(shop, order.id, 'READY');
}
async function complete(r: Account, id: string) {
  await sleep(1600);
  await move(r, id, 'PICKED_UP');
  await sleep(4800);
  await move(r, id, 'DELIVERED');
  active.set(r.id, active.get(r.id)! - 1);
  const { data } = await call('orders/' + id, byOrder.get(id));
  assert.equal(data.rider_id, r.id);
  assert.equal(data.status, 'DELIVERED');
  delivered.add(id);
}
const pending: Promise<void>[] = [];
let failure: unknown;
async function poll(r: Account) {
  const {
    data: { offers },
  } = await call('riders/' + r.id + '/offers', r);
  for (const offer of offers) {
    const id = offer.order_id;
    if (!byOrder.has(id)) continue;
    const path = 'riders/' + r.id + '/offers/' + offer.offer_id + '/accept';
    const race = await Promise.all([1, 2].map(() => call(path, r, undefined, {}, 'POST', true)));
    assert.equal(race.filter((x) => x.ok).length, 1, 'Expected exactly one winning accept');
    duplicatesRejected++;
    assert(!assigned.has(id), 'Order assigned twice');
    assigned.set(id, r.id);
    latencies.push(Date.now() - readyAt.get(id)!);
    const load = (active.get(r.id) ?? 0) + 1;
    assert(load <= r.capacity, 'Rider over capacity');
    active.set(r.id, load);
    peak = Math.max(peak, load);
    pending.push(
      complete(r, id).catch((e) => {
        failure = e;
      }),
    );
  }
}
console.log(
  'Starting ' + N + ' orders and ' + riderCount + ' moving riders against ' + new URL(base).origin,
);
await parallel(riders, 16, position);
const creation = parallel(customers, 18, place).catch((e) => {
  failure = e;
});
let lastPing = Date.now();
while (delivered.size < N) {
  if (failure) throw failure;
  if (Date.now() - start > 120000)
    throw Error('Two-minute deadline reached with ' + delivered.size + ' deliveries');
  if (Date.now() - lastPing >= 4800) {
    lastPing = Date.now();
    await parallel(riders, 16, position);
  }
  await parallel(riders, 16, poll);
  await sleep(300);
}
await creation;
await Promise.all(pending);
assert.equal(assigned.size, N);
assert.equal(delivered.size, N);
assert.equal(
  [...active.values()].reduce((a, b) => a + b, 0),
  0,
);
latencies.sort((a, b) => a - b);
const percentile = (p: number) => latencies[Math.ceil(N * p) - 1];
console.log(
  JSON.stringify(
    {
      created: N,
      riders: riderCount,
      assigned: assigned.size,
      delivered: delivered.size,
      duplicate_accepts_rejected: duplicatesRejected,
      double_assignments: 0,
      peak_rider_load: peak,
      capacity: 2,
      pings,
      requests,
      ready_to_accept_ms: { p50: percentile(0.5), p95: percentile(0.95), max: percentile(1) },
      elapsed_seconds: (Date.now() - start) / 1000,
    },
    null,
    2,
  ),
);
