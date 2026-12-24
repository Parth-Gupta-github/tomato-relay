import pg, { type Pool } from 'pg';
import type { ServerResponse } from 'node:http';
import { authorize, fail, present, type Actor, type Order, type Point } from './domain.js';

type Snapshot = Order & {
  lat: number;
  lng: number;
  seen_at: Date | null;
  rider_lat: number | null;
  rider_lng: number | null;
  online: boolean;
  distance_m: number;
  offer_expires_at: Date | null;
  clock: Date;
};
export async function snapshot(db: Pool, id: string, user?: Actor) {
  const {
    rows: [row],
  } = await db.query<Snapshot>(
    `
    SELECT o.*,a.lat,a.lng,p.lat AS rider_lat,p.lng AS rider_lng,p.seen_at,
      coalesce(p.seen_at>now()-interval '60 seconds',false) AS online,
      CASE WHEN o.status='PICKED_UP' THEN
        earth_distance(ll_to_earth(p.lat,p.lng),ll_to_earth(o.delivery_lat,o.delivery_lng))
      ELSE earth_distance(ll_to_earth(a.lat,a.lng),ll_to_earth(o.delivery_lat,o.delivery_lng))
        +coalesce(earth_distance(ll_to_earth(p.lat,p.lng),ll_to_earth(a.lat,a.lng)),0)
      END AS distance_m, f.expires_at AS offer_expires_at, now() AS clock
    FROM orders o JOIN actors a ON a.id=o.restaurant_id
      LEFT JOIN positions p ON p.rider_id=o.rider_id AND o.status IN ('READY','PICKED_UP')
      LEFT JOIN offers f ON f.order_id=o.id AND f.state='OPEN' AND f.expires_at>now()
    WHERE o.id=$1`,
    [id],
  );
  if (!row) fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
  if (user) authorize(user, row);
  const finished = row.status === 'CANCELLED' || row.status === 'DELIVERED';
  const elapsed = Math.max(0, (row.clock.getTime() - row.updated_at.getTime()) / 1000);
  const prep =
    row.status === 'PLACED' ? 900 : row.status === 'ACCEPTED' ? Math.max(60, 720 - elapsed) : 0;
  const handover = row.status === 'PICKED_UP' ? 0 : row.rider_id ? 90 : 240;
  // 22 km/h city speed with 25% road detour over spherical distance.
  const eta = finished ? 0 : Math.ceil((row.distance_m * 1.25) / 6.11 + prep + handover + 30);
  return {
    ...present(row),
    restaurant_location: { lat: row.lat, lng: row.lng },
    rider_location: row.seen_at
      ? { lat: row.rider_lat!, lng: row.rider_lng!, seen_at: row.seen_at }
      : null,
    rider_online: row.online,
    offer_expires_at: row.offer_expires_at,
    eta_seconds: eta,
    eta_minutes: Math.ceil(eta / 60),
    eta_at: finished ? null : new Date(row.clock.getTime() + eta * 1000),
    as_of: row.clock,
  };
}
export type Tracking = Awaited<ReturnType<typeof snapshot>>;

export async function routeFor(db: Pool, rider: string) {
  const { rows } = await db.query<Order & Point>(
    `SELECT o.*,a.lat,a.lng FROM orders o
    JOIN actors a ON a.id=o.restaurant_id
    WHERE o.rider_id=$1 AND o.status IN ('READY','PICKED_UP') ORDER BY o.assigned_at`,
    [rider],
  );
  const pos = await db.query<Point>('SELECT lat,lng FROM positions WHERE rider_id=$1', [rider]);
  let current = pos.rows[0];
  const stops: { type: 'pickup' | 'dropoff'; order_ids: string[]; location: Point }[] = [];
  const orders = [...rows];
  const picked = new Set(rows.filter((o) => o.status === 'PICKED_UP').map((o) => o.id));
  // Nearest feasible stop. Coalesce a shared pickup and never drop off before pickup.
  while (orders.length) {
    const target = (o: Order & Point) =>
      picked.has(o.id) ? { lat: o.delivery_lat, lng: o.delivery_lng } : { lat: o.lat, lng: o.lng };
    const distance = (p: Point) =>
      Math.hypot(p.lat - current.lat, (p.lng - current.lng) * Math.cos((current.lat * Math.PI) / 180));
    orders.sort((a, b) => distance(target(a)) - distance(target(b)));
    const next = orders[0];
    current = target(next);
    if (picked.has(next.id)) {
      stops.push({ type: 'dropoff', order_ids: [next.id], location: current });
      orders.shift();
    } else {
      const ids = orders
        .filter((o) => !picked.has(o.id) && o.restaurant_id === next.restaurant_id)
        .map((o) => o.id);
      ids.forEach((id) => picked.add(id));
      stops.push({ type: 'pickup', order_ids: ids, location: current });
    }
  }
  return { rider_id: rider, stops };
}

type Channel = { clients: Set<ServerResponse>; running: boolean; dirty: boolean; last: number };
export class Gateway {
  private streams = new Map<string, Channel>();
  private listener?: pg.Client;
  private retry?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private closed = false;
  constructor(
    private db: Pool,
    private url: string,
    private log: (e: unknown) => void,
  ) {}
  start() {
    this.timer = setInterval(() => {
      for (const [id, channel] of this.streams) if (Date.now() - channel.last > 4500) this.publish(id);
    }, 1000);
  }
  private async listen() {
    if (this.closed || this.listener || !this.streams.size) return;
    const client = new pg.Client({
      connectionString: this.url,
      keepAlive: true,
      connectionTimeoutMillis: 5000,
    });
    this.listener = client;
    const reconnect = () => {
      if (this.closed || this.listener !== client) return;
      this.listener = undefined;
      void client.end().catch(() => {});
      this.retry = setTimeout(() => void this.listen(), 1500);
    };
    client.on('error', (e) => {
      this.log(e);
      reconnect();
    });
    client.on('end', reconnect);
    client.on('notification', (msg) => {
      if (msg.payload) this.publish(msg.payload);
    });
    try {
      await client.connect();
      await client.query('LISTEN relay_orders');
      if (this.listener !== client) return;
      for (const id of this.streams.keys()) this.publish(id);
    } catch (e) {
      if (this.listener !== client) return;
      this.log(e);
      reconnect();
    }
  }
  subscribe(id: string, res: ServerResponse, expires: number) {
    let channel = this.streams.get(id);
    if (!channel) {
      channel = { clients: new Set(), running: false, dirty: false, last: 0 };
      this.streams.set(id, channel);
    }
    channel.clients.add(res);
    const limit = setTimeout(() => res.end(), Math.max(1, expires - Date.now()));
    res.once('close', () => {
      clearTimeout(limit);
      channel.clients.delete(res);
      if (!channel.clients.size) this.streams.delete(id);
      if (!this.streams.size) void this.disconnect();
    });
    // No idle LISTEN session to reconnect when a serverless database suspends.
    void this.listen();
    this.publish(id);
  }
  private async disconnect() {
    clearTimeout(this.retry);
    const client = this.listener;
    this.listener = undefined;
    await client?.end().catch(() => {});
  }
  private async publish(id: string) {
    const channel = this.streams.get(id);
    if (!channel) return;
    if (channel.running) {
      channel.dirty = true;
      return;
    }
    channel.running = true;
    try {
      do {
        channel.dirty = false;
        const state = await snapshot(this.db, id);
        const frame = 'data: ' + JSON.stringify({ type: 'tracking', ...state }) + '\n\n';
        for (const client of channel.clients) {
          if (!client.write(frame)) client.destroy();
          else if (['CANCELLED', 'DELIVERED'].includes(state.status)) client.end();
        }
        channel.last = Date.now();
      } while (channel.dirty && channel.clients.size);
    } catch (e) {
      this.log(e);
    } finally {
      channel.running = false;
    }
  }
  async close() {
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    for (const channel of this.streams.values()) for (const client of channel.clients) client.end();
    await this.disconnect();
  }
}
