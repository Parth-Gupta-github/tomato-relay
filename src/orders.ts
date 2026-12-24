import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { transaction } from './db.js';
import {
  allow,
  authorize,
  fail,
  lockOrder,
  present,
  record,
  type Actor,
  type Order,
  type Status,
} from './domain.js';
import type { CreateInput } from './schema.js';

const cents = (n: number) => Math.round(n * 100);
function price(body: CreateInput) {
  const items = (body.items ?? []).map((i) => {
    const unit_price = i.unit_price ?? i.price;
    if (!unit_price) fail(400, 'INVALID_PRICE', 'Supply a unit_price for each item.');
    if ((i.price && i.price !== unit_price) || (i.quantity && i.qty && i.quantity !== i.qty))
      fail(400, 'CONFLICTING_ITEM', 'Conflicting item fields.');
    return { name: i.name, item_id: i.item_id, quantity: i.quantity ?? i.qty ?? 1, unit_price };
  });
  const total = items.length
    ? items.reduce((sum, i) => sum + cents(i.unit_price) * i.quantity, 0) / 100
    : body.total;
  if (!total || total > 99999999) fail(400, 'INVALID_TOTAL', 'Provide items or a valid total.');
  if (body.total && cents(total) !== cents(body.total))
    fail(400, 'TOTAL_MISMATCH', 'Total does not match items.');
  return { items, total };
}
export async function createOrder(db: Pool, user: Actor, key: string, body: CreateInput) {
  allow(user, 'customer');
  const { items, total } = price(body);
  if ((body.delivery_lat == null) !== (body.delivery_lng == null))
    fail(400, 'INVALID_LOCATION', 'Supply both delivery coordinates.');
  const lat = body.delivery_location?.lat ?? body.delivery_lat;
  const lng = body.delivery_location?.lng ?? body.delivery_lng;
  const hash = createHash('sha256')
    .update(JSON.stringify([body.restaurant_id, items, total, lat, lng]))
    .digest('hex');
  return transaction(db, async (tx) => {
    const shop = await tx.query("SELECT id FROM actors WHERE id=$1 AND role='restaurant' AND fleet=$2", [
      body.restaurant_id,
      user.fleet,
    ]);
    if (!shop.rowCount) fail(404, 'RESTAURANT_NOT_FOUND', 'Restaurant not found.');
    const insert = await tx.query<Order>(
      `
      INSERT INTO orders(customer_id,restaurant_id,items,total,delivery_lat,delivery_lng,idempotency_key,request_hash)
      SELECT id,$2,$3,$4,COALESCE($5,lat),COALESCE($6,lng),$7,$8 FROM actors WHERE id=$1
      ON CONFLICT (customer_id,idempotency_key) DO NOTHING RETURNING *`,
      [user.sub, body.restaurant_id, JSON.stringify(items), total, lat, lng, key, hash],
    );
    if (insert.rowCount) {
      await record(tx, insert.rows[0].id, 'placed');
      return { created: true, order: present(insert.rows[0]) };
    }
    // Separate SELECT gets a fresh READ COMMITTED snapshot after a concurrent insert finishes.
    const existing = await tx.query<Order & { request_hash: string }>(
      'SELECT * FROM orders WHERE customer_id=$1 AND idempotency_key=$2',
      [user.sub, key],
    );
    if (existing.rows[0]?.request_hash !== hash)
      fail(409, 'KEY_REUSED', 'Idempotency key belongs to another request.');
    return { created: false, order: present(existing.rows[0]) };
  });
}

const transitions: Partial<Record<Status, Status>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'READY',
  READY: 'PICKED_UP',
  PICKED_UP: 'DELIVERED',
};
export async function transition(db: Pool, user: Actor, id: string, to: Status) {
  return transaction(db, async (tx) => {
    const order = await lockOrder(tx, id);
    authorize(user, order);
    if (to === 'CANCELLED') {
      allow(user, 'customer', 'restaurant', 'admin');
      const cancellable =
        user.role === 'customer' ? ['PLACED', 'ACCEPTED'] : ['PLACED', 'ACCEPTED', 'READY'];
      if (!cancellable.includes(order.status))
        fail(409, 'CANNOT_CANCEL', 'Order is past the cancellation window.');
      await tx.query("UPDATE offers SET state='CANCELLED' WHERE order_id=$1 AND state='OPEN'", [id]);
    } else {
      if (transitions[order.status] !== to)
        fail(409, 'INVALID_TRANSITION', 'Cannot move from ' + order.status + ' to ' + to + '.');
      if (to === 'ACCEPTED' || to === 'READY') allow(user, 'restaurant', 'admin');
      else allow(user, 'rider', 'admin');
      if (!order.paid_at)
        fail(409, 'PAYMENT_REQUIRED', 'A verified payment is required before acceptance.');
      if (to === 'PICKED_UP' && !order.rider_id)
        fail(409, 'UNASSIGNED', 'A rider must accept an offer first.');
    }
    const { rows } = await tx.query<Order>(
      `UPDATE orders SET status=$2, updated_at=clock_timestamp(),
      ready_at=CASE WHEN $2::order_status='READY' THEN clock_timestamp() ELSE ready_at END WHERE id=$1 RETURNING *`,
      [id, to],
    );
    if (to === 'READY') await tx.query('INSERT INTO dispatch_jobs(order_id) VALUES ($1)', [id]);
    if (to === 'CANCELLED' || to === 'DELIVERED') {
      await tx.query('DELETE FROM dispatch_jobs WHERE order_id=$1', [id]);
      await tx.query('DELETE FROM reservations WHERE order_id=$1', [id]);
    }
    await record(tx, id, 'status');
    return present(rows[0]);
  });
}
