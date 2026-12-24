import type { Pool, PoolClient } from 'pg';
import { transaction } from './db.js';
import { fail, lockOrder, present, record, type Order, type Point } from './domain.js';

export async function ping(db: Pool, id: string, p: Point) {
  const { rows } = await db.query(
    `WITH moved AS (
    INSERT INTO positions(rider_id,lat,lng) VALUES ($1,$2,$3)
    ON CONFLICT(rider_id) DO UPDATE SET lat=excluded.lat,lng=excluded.lng,seen_at=clock_timestamp()
    RETURNING rider_id,seen_at
  ) SELECT seen_at,pg_notify('relay_orders',o.id::text) FROM moved m
    LEFT JOIN orders o ON o.rider_id=m.rider_id AND o.status IN ('READY','PICKED_UP')`,
    [id, p.lat, p.lng],
  );
  return { online: true, seen_at: rows[0].seen_at };
}
export async function inbox(db: Pool, id: string) {
  const { rows } = await db.query(
    `SELECT id AS offer_id,order_id,expires_at,distance_m,radius_m,batched
    FROM offers WHERE rider_id=$1 AND state='OPEN' AND expires_at>clock_timestamp()
    ORDER BY expires_at`,
    [id],
  );
  return { offers: rows };
}
export async function accept(db: Pool, rider: string, offer: string) {
  return transaction(db, async (tx) => {
    const ref = await tx.query('SELECT order_id FROM offers WHERE id=$1 AND rider_id=$2', [
      offer,
      rider,
    ]);
    if (!ref.rowCount) fail(404, 'OFFER_NOT_FOUND', 'Offer not found for this rider.');
    const order = await lockOrder(tx, ref.rows[0].order_id);
    // Recheck inside the lock. The worker may have expired the offer while we waited.
    const win = await tx.query(
      `UPDATE offers f SET state='ACCEPTED'
      FROM reservations r,positions p WHERE f.id=$1 AND f.state='OPEN'
      AND f.expires_at>clock_timestamp() AND r.offer_id=f.id AND p.rider_id=f.rider_id
      AND p.seen_at>clock_timestamp()-interval '60 seconds'`,
      [offer],
    );
    if (!win.rowCount || order.status !== 'READY' || order.rider_id)
      fail(409, 'OFFER_UNAVAILABLE', 'Offer expired, already resolved or rider offline.');
    const { rows } = await tx.query<Order>(
      `UPDATE orders SET rider_id=$2,assigned_at=clock_timestamp(),
      updated_at=clock_timestamp() WHERE id=$1 RETURNING *`,
      [order.id, rider],
    );
    await tx.query('DELETE FROM dispatch_jobs WHERE order_id=$1', [order.id]);
    await record(tx, order.id, 'assigned');
    return { ...present(rows[0]), order_id: order.id, offer_id: offer };
  });
}

interface Job extends Order {
  lat: number;
  lng: number;
  fleet: string;
  radius: number;
  attempts: number;
}
async function reserve(tx: PoolClient, job: Job) {
  // Coarse GiST bounding box, exact spherical filter, then nearest-first. A locked
  // rider is busy in another dispatch transaction and can safely be skipped.
  const nearest = await tx.query<{ id: string; distance: number }>(
    `
    SELECT a.id, round(earth_distance(ll_to_earth(p.lat,p.lng),ll_to_earth($1,$2)))::int AS distance
    FROM positions p JOIN actors a ON a.id=p.rider_id
    WHERE a.fleet=$3 AND p.seen_at>statement_timestamp()-interval '60 seconds'
      AND earth_box(ll_to_earth($1,$2),$4) @> ll_to_earth(p.lat,p.lng)
      AND earth_distance(ll_to_earth(p.lat,p.lng),ll_to_earth($1,$2)) <= $4
      AND NOT EXISTS (SELECT 1 FROM offers f WHERE f.order_id=$5 AND f.rider_id=a.id
        AND f.state='EXPIRED' AND f.expires_at>statement_timestamp()-interval '60 seconds')
      AND EXISTS (SELECT 1 FROM rider_slots s WHERE s.rider_id=a.id AND NOT EXISTS
        (SELECT 1 FROM reservations v WHERE v.rider_id=s.rider_id AND v.slot=s.slot))
    ORDER BY ll_to_earth(p.lat,p.lng) <-> ll_to_earth($1,$2), a.id
    LIMIT 1 FOR NO KEY UPDATE OF a SKIP LOCKED`,
    [job.lat, job.lng, job.fleet, job.radius, job.id],
  );
  const rider = nearest.rows[0];
  if (!rider) return false;
  // A new statement sees any reservations committed before we acquired the rider.
  const free = await tx.query(
    `SELECT s.slot, EXISTS(
      SELECT 1 FROM reservations v JOIN orders o ON o.id=v.order_id
      WHERE v.rider_id=$1 AND o.restaurant_id=$2 AND o.status='READY'
        AND earth_distance(ll_to_earth(o.delivery_lat,o.delivery_lng),ll_to_earth($3,$4))<=1500
    ) AS batched FROM rider_slots s
    WHERE s.rider_id=$1 AND NOT EXISTS
      (SELECT 1 FROM reservations v WHERE v.rider_id=s.rider_id AND v.slot=s.slot)
    ORDER BY s.slot LIMIT 1`,
    [rider.id, job.restaurant_id, job.delivery_lat, job.delivery_lng],
  );
  if (!free.rowCount) return false;
  const { slot, batched } = free.rows[0];
  const {
    rows: [offer],
  } = await tx.query(
    `INSERT INTO offers(order_id,rider_id,distance_m,radius_m,batched)
    VALUES ($1,$2,$3,$4,$5) RETURNING id,expires_at`,
    [job.id, rider.id, rider.distance, job.radius, batched],
  );
  await tx.query('INSERT INTO reservations(order_id,rider_id,slot,offer_id) VALUES ($1,$2,$3,$4)', [
    job.id,
    rider.id,
    slot,
    offer.id,
  ]);
  await tx.query('UPDATE dispatch_jobs SET due_at=$2,attempts=attempts+1 WHERE order_id=$1', [
    job.id,
    offer.expires_at,
  ]);
  await record(tx, job.id, 'offered');
  return true;
}

export async function dispatchOne(db: Pool) {
  return transaction(db, async (tx) => {
    // All state changes lock the order first. A job remains durable until acceptance.
    const {
      rows: [job],
    } = await tx.query<Job>(`
      SELECT o.*,a.lat,a.lng,a.fleet,j.attempts,
        CASE WHEN o.ready_at<statement_timestamp()-interval '45 seconds' THEN 10000
          WHEN (SELECT count(*) FROM (SELECT 1 FROM orders q WHERE q.restaurant_id=a.id
              AND q.status='READY' AND q.rider_id IS NULL LIMIT 5) demand)>=5
            OR o.ready_at<statement_timestamp()-interval '15 seconds' THEN 6000
          ELSE 3000 END AS radius
      FROM dispatch_jobs j JOIN orders o ON j.order_id=o.id JOIN actors a ON a.id=o.restaurant_id
      WHERE j.due_at<=statement_timestamp() AND o.status='READY' AND o.rider_id IS NULL
      ORDER BY j.due_at LIMIT 1 FOR UPDATE OF o,j SKIP LOCKED`);
    if (!job) return false;
    const expired = await tx.query(
      `UPDATE offers SET state='EXPIRED'
      WHERE order_id=$1 AND state='OPEN' AND expires_at<=clock_timestamp() RETURNING id`,
      [job.id],
    );
    if (expired.rowCount) {
      await tx.query('DELETE FROM reservations WHERE order_id=$1', [job.id]);
      await record(tx, job.id, 'expired');
    }
    if (!(await reserve(tx, job))) {
      await tx.query(
        `UPDATE dispatch_jobs SET due_at=clock_timestamp()+$2::int*interval '1 millisecond',
        attempts=attempts+1 WHERE order_id=$1`,
        [job.id, Math.min(2500, 250 * (1 + job.attempts))],
      );
    }
    return true;
  });
}

export function startWorkers(db: Pool, count: number, log: (e: unknown) => void, parkIdle = false) {
  let stopping = false;
  let generation = 0;
  const sleepers = new Set<() => void>();
  function wake() {
    generation++;
    for (const resume of sleepers) resume();
  }
  function wait(delay: number | undefined) {
    return new Promise<void>((resolve) => {
      function resume() {
        clearTimeout(timer);
        sleepers.delete(resume);
        resolve();
      }
      const timer = delay === undefined ? undefined : setTimeout(resume, delay);
      sleepers.add(resume);
    });
  }
  async function run() {
    while (!stopping) {
      const before = generation;
      let next: number | undefined = 100;
      try {
        if (await dispatchOne(db)) continue;
        if (parkIdle) {
          // The queue owns deadlines, including retries when no rider is available.
          const { rows } = await db.query<{ ms: number }>(`
            SELECT ceil(extract(epoch FROM due_at - clock_timestamp()) * 1000)::int AS ms
            FROM dispatch_jobs ORDER BY due_at LIMIT 1`);
          next = rows.length ? Math.max(50, rows[0].ms) : undefined;
        }
      } catch (e) {
        log(e);
        next = 750;
      }
      // Do not miss a commit that happened during the two database reads.
      if (!stopping && before === generation) await wait(next);
    }
  }
  const tasks = Array.from({ length: count }, run);
  return {
    wake,
    async stop() {
      stopping = true;
      wake();
      await Promise.all(tasks);
    },
  };
}
