// Run after npm run build and npm start. Creates one isolated demonstration order.
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { settings } from '../dist/config.js';

const config = settings();
const base = 'http://127.0.0.1:' + config.port;
const stop = AbortSignal.timeout(60000);
const direct = new pg.Client({
  connectionString: config.directUrl,
  enableChannelBinding: true,
  connectionTimeoutMillis: 15000,
});

async function request(path, user, body, method = 'POST') {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(user ? { Authorization: 'Bearer ' + user.token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: stop,
  });
  assert.ok(response.ok, method + ' ' + path + ' failed with HTTP ' + response.status);
  return response.json();
}

async function* frames(response) {
  let data = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    data += chunk;
    let end;
    while ((end = data.indexOf('\n\n')) >= 0) {
      const frame = data.slice(0, end);
      data = data.slice(end + 2);
      if (frame.startsWith('data: ')) yield JSON.parse(frame.slice(6));
    }
  }
}

async function verify() {
  assert.ok(new URL(config.url).hostname.endsWith('.neon.tech'), 'Expected a Neon endpoint');
  assert.ok(new URL(config.url).hostname.includes('-pooler.'), 'Expected a pooled DATABASE_URL');
  assert.ok(!new URL(config.directUrl).hostname.includes('-pooler.'), 'Expected a direct session URL');
  await direct.connect();
  const schema = await direct.query("SELECT name FROM migrations WHERE name='001_dispatch.sql'");
  assert.equal(schema.rowCount, 1);
  const health = await request('/health', null, undefined, 'GET');
  assert.equal(health.status, 'ok');
  assert.ok(health.demo && health.eval, 'Enable both demo and evaluation routes');
  console.log('PASS  Direct Neon migration check and pooled API readiness');

  const { customer, restaurant, rider, order_id: id } = await request('/api/demo/session');
  const path = '/api/orders/' + id;
  const riderPath = '/api/riders/' + rider.id;
  const move = (user, status) => request(path + '/status', user, { status });
  const initial = await request(path, customer, undefined, 'GET');
  assert.equal(initial.status, 'PLACED');
  assert.equal(initial.paid, true);
  const tracking = await fetch(base + path + '/track', {
    headers: { Authorization: 'Bearer ' + customer.token },
    signal: stop,
  });
  assert.equal(tracking.status, 200);
  assert.match(tracking.headers.get('content-type') ?? '', /text\/event-stream/);
  const stream = frames(tracking);
  const first = await stream.next();
  assert.equal(first.value?.status, 'PLACED');
  await move(restaurant, 'ACCEPTED');
  await move(restaurant, 'READY');
  let offer;
  for (let i = 0; i < 40 && !offer; i++) {
    const inbox = await request(riderPath + '/offers', rider, undefined, 'GET');
    offer = inbox.offers.find((item) => item.order_id === id);
    if (!offer) await sleep(200);
  }
  assert.ok(offer, 'Offer did not arrive');
  const accepted = await request(riderPath + '/offers/' + offer.offer_id + '/accept', rider);
  assert.equal(accepted.rider_id, rider.id);
  console.log('PASS  Signed payment, READY queue, rider offer and acceptance');
  await move(rider, 'PICKED_UP');
  const point = { lat: 12.978, lng: 77.607 };
  await request(riderPath + '/location', rider, point);
  let moved = false;
  for (;;) {
    const { value, done } = await stream.next();
    if (done) break;
    if (value.status === 'PICKED_UP' && value.rider_location?.lng === point.lng) {
      assert.ok(value.eta_seconds > 0);
      moved = true;
      break;
    }
  }
  assert.ok(moved, 'Tracking missed the rider ping');
  const answer = await request('/api/support/ask', customer, {
    order_id: id,
    question: 'Where is my order?',
  });
  assert.equal(answer.status, 'PICKED_UP');
  assert.ok(answer.tool_calls.includes('get_order'));
  console.log('PASS  Authenticated SSE movement, ETA and grounded support');
  await move(rider, 'DELIVERED');
  let delivered = false;
  for await (const s of stream) if (s.status === 'DELIVERED' && s.eta_seconds === 0) delivered = true;
  assert.ok(delivered, 'Tracking missed delivery');
  const result = await direct.query(`
    SELECT status, rider_id,
      (SELECT count(*)::int FROM payment_events WHERE order_id=o.id) AS payments,
      (SELECT count(*)::int FROM offers WHERE order_id=o.id AND state='ACCEPTED') AS winners,
      (SELECT count(*)::int FROM reservations WHERE order_id=o.id) AS slots,
      (SELECT count(*)::int FROM dispatch_jobs WHERE order_id=o.id) AS jobs
    FROM orders o WHERE id=$1`, [id]);
  assert.deepEqual(result.rows[0], {
    status: 'DELIVERED', rider_id: rider.id, payments: 1, winners: 1, slots: 0, jobs: 0,
  });
  console.log('PASS  Persisted DELIVERED in Neon, 1 payment, 1 winner, 0 slots held, 0 pending jobs');
}

try {
  await verify();
} finally {
  await direct.end();
}
