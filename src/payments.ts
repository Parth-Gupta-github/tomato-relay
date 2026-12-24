import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Pool } from 'pg';
import { transaction } from './db.js';
import { fail, lockOrder, record } from './domain.js';
import type { Payment } from './schema.js';

export function signPayment(secret: string, raw: Buffer | string, t = Math.floor(Date.now() / 1000)) {
  const mac = createHmac('sha256', secret)
    .update(String(t) + '.')
    .update(raw)
    .digest('hex');
  return 't=' + t + ',v1=' + mac;
}
export function verifyPayment(secret: string, raw: Buffer, header: string | undefined) {
  const parts = /^t=(\d{10}),\s*v1=([\da-fA-F]{64})$/.exec(header ?? '');
  if (!parts || Math.abs(Math.floor(Date.now() / 1000) - Number(parts[1])) > 300)
    fail(401, 'INVALID_SIGNATURE', 'Missing, malformed or stale signature.');
  const expected = createHmac('sha256', secret)
    .update(parts[1] + '.')
    .update(raw)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(parts[2], 'hex')))
    fail(401, 'INVALID_SIGNATURE', 'Invalid signature.');
}
export async function pay(db: Pool, event: Payment) {
  const { order_id, amount } = event.data;
  return transaction(db, async (tx) => {
    const order = await lockOrder(tx, order_id);
    if (order.paid_at) fail(409, 'ALREADY_PAID', 'This order already has a payment.');
    if (order.status !== 'PLACED') fail(409, 'NOT_PAYABLE', 'This order cannot receive payment.');
    if (order.total !== amount) fail(422, 'AMOUNT_MISMATCH', 'Amount must match order total.');
    const inserted = await tx.query(
      `INSERT INTO payment_events(event_id,order_id,amount)
      VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`,
      [event.id, order_id, amount],
    );
    if (!inserted.rowCount) fail(409, 'EVENT_REPLAY', 'Duplicate payment event.');
    await tx.query(
      'UPDATE orders SET paid_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1',
      [order_id],
    );
    await record(tx, order_id, 'paid');
    return { order_id, paid: true };
  });
}
