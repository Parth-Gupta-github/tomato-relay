import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { config } from 'dotenv';
import { signPayment } from '../src/payments.js';
config({ quiet: true });
const base = process.env.BASE_URL ?? 'http://127.0.0.1:' + (process.env.PORT ?? 3000);
const secret = process.env.WEBHOOK_SECRET;
if (!secret) throw Error('Supply WEBHOOK_SECRET');
interface Account {
  id: string;
  token: string;
}
async function post(
  path: string,
  user?: Account,
  body?: unknown,
  headers: Record<string, string> = {},
  expected = 200,
) {
  const res = await fetch(base + '/api/' + path, {
    method: 'POST',
    headers: {
      ...(user ? { Authorization: 'Bearer ' + user.token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(res.status, expected, path);
  return (await res.json()) as any;
}
async function get(path: string, user: Account) {
  const res = await fetch(base + '/api/' + path, {
    headers: { Authorization: 'Bearer ' + user.token },
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(res.status, 200, path);
  return (await res.json()) as any;
}
const {
  riders: [near, far],
  customers: [buyer],
  restaurants: [shop],
} = await post('eval/actors', undefined, {
  riders: 2,
  restaurants: 1,
  customers: 1,
  rider_capacity: 1,
  near: { lat: 13, lng: 77 },
});
const riders = (who: Account) => 'riders/' + who.id;
await post(riders(near) + '/location', near, { lat: 13, lng: 77.001 });
await post(riders(far) + '/location', far, { lat: 13, lng: 77.006 });
const start = Date.now();
const order = await post(
  'orders',
  buyer,
  { restaurant_id: shop.id, total: 200 },
  { 'Idempotency-Key': randomUUID() },
  201,
);
const raw = JSON.stringify({
  id: randomUUID(),
  type: 'payment.succeeded',
  data: { order_id: order.id, amount: 200 },
});
await post('payments/webhook', undefined, raw, { 'X-Signature': signPayment(secret, raw) });
const path = 'orders/' + order.id;
const status = (who: Account, value: string) => post(path + '/status', who, { status: value });
await status(shop, 'ACCEPTED');
await status(shop, 'READY');
async function waitForOffer(who: Account) {
  const end = Date.now() + 7000;
  while (Date.now() < end) {
    const offer = (await get(riders(who) + '/offers', who)).offers[0];
    if (offer) {
      assert.equal(offer.order_id, order.id);
      return offer.offer_id;
    }
    await sleep(150);
  }
  throw Error('Offer not received before deadline');
}
const first = await waitForOffer(near);
const accept = (who: Account, offer: string, code = 200) =>
  post(riders(who) + '/offers/' + offer + '/accept', who, undefined, {}, code);
console.log('Nearest rider has an offer. Leaving it open for 30 seconds.');
await sleep(30200);
await accept(near, first, 409);
const second = await waitForOffer(far);
await accept(far, second);
const read = () => get(path, buyer);
assert.equal((await read()).rider_online, true);
console.log('Late accept rejected and next rider assigned after ' + (Date.now() - start) + ' ms.');
await sleep(Math.max(0, 61000 - (Date.now() - start)));
assert.equal((await read()).rider_online, false);
const support = await post('support/ask', buyer, { order_id: order.id, question: 'Why is it late?' });
assert.equal(support.delay_reason, 'RIDER_OFFLINE');
await post(riders(far) + '/location', far, { lat: 13, lng: 77.001 });
assert.equal((await read()).rider_online, true);
await status(far, 'PICKED_UP');
await status(far, 'DELIVERED');
console.log('Passed 60-second silence, offline classification, heartbeat recovery and delivery.');
