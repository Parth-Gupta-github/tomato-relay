import type { DB } from './db.js';
export type Role = 'customer' | 'restaurant' | 'rider' | 'admin';
export type Actor = { sub: string; role: Role; fleet: string };
export type Point = { lat: number; lng: number };
export const statuses = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'] as const;
export type Status = (typeof statuses)[number];
export interface Order {
  id: string;
  status: Status;
  total: number;
  customer_id: string;
  restaurant_id: string;
  rider_id: string | null;
  items: unknown[];
  delivery_lat: number;
  delivery_lng: number;
  paid_at: Date | null;
  assigned_at: Date | null;
  created_at: Date;
  ready_at: Date | null;
  updated_at: Date;
}
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export function fail(status: number, code: string, message: string): never {
  throw new AppError(status, code, message);
}
export function allow(actor: Actor, ...roles: Role[]) {
  if (!roles.includes(actor.role)) fail(403, 'FORBIDDEN', 'This role cannot perform that action.');
}
export function ownRider(actor: Actor, id: string) {
  allow(actor, 'rider');
  if (actor.sub !== id) fail(403, 'FORBIDDEN', 'Use your own rider ID.');
}
export function authorize(actor: Actor, order: Order) {
  if (actor.role === 'admin') return;
  const owner = { customer: order.customer_id, rider: order.rider_id, restaurant: order.restaurant_id };
  if (owner[actor.role] !== actor.sub) fail(403, 'FORBIDDEN', 'You do not have access to this order.');
}
export async function lockOrder(tx: DB, id: string): Promise<Order> {
  const { rows } = await tx.query<Order>('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id]);
  return rows[0] ?? fail(404, 'ORDER_NOT_FOUND', 'Order not found.');
}
export function present(o: Order) {
  return {
    id: o.id,
    status: o.status,
    total: o.total,
    items: o.items,
    customer_id: o.customer_id,
    restaurant_id: o.restaurant_id,
    rider_id: o.rider_id,
    paid: !!o.paid_at,
    paid_at: o.paid_at,
    delivery_location: { lat: o.delivery_lat, lng: o.delivery_lng },
    created_at: o.created_at,
    updated_at: o.updated_at,
    ready_at: o.ready_at,
    assigned_at: o.assigned_at,
  };
}
export async function record(tx: DB, id: string, kind: string) {
  await tx.query(
    `WITH event AS (
      INSERT INTO order_events(order_id,kind,status) SELECT id,$2,status FROM orders WHERE id=$1
      RETURNING order_id)
    SELECT pg_notify('relay_orders',order_id::text) FROM event`,
    [id, kind],
  );
}
