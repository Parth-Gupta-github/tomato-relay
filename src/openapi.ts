import { Type as T, type TSchema } from '@sinclair/typebox';
import type { SwaggerTransform } from '@fastify/swagger';
import { coordinates, point, uuid } from './schema.js';
import { statuses } from './domain.js';

const time = T.String({ format: 'date-time' });
const when = T.String({ format: 'date-time', nullable: true });
const status = T.String({ enum: [...statuses] });
const account = { id: uuid, token: T.String({ description: '24-hour Bearer JWT' }) };
const common = {
  id: uuid,
  status,
  total: T.Number(),
  items: T.Array(
    T.Object({
      quantity: T.Integer(),
      unit_price: T.Number(),
      name: T.Optional(T.String()),
      item_id: T.Optional(T.String()),
    }),
  ),
  customer_id: uuid,
  restaurant_id: uuid,
  rider_id: T.String({ format: 'uuid', nullable: true }),
  paid: T.Boolean(),
  paid_at: when,
  delivery_location: point,
  created_at: time,
  updated_at: time,
  ready_at: when,
  assigned_at: when,
};
const live = {
  ...common,
  restaurant_location: point,
  rider_location: T.Object({ ...coordinates, seen_at: time }, { nullable: true }),
  rider_online: T.Boolean(),
  offer_expires_at: when,
  eta_seconds: T.Integer(),
  eta_minutes: T.Integer(),
  eta_at: when,
  as_of: time,
};
const order = T.Object(common);
const error = T.Object({ error: T.Object({ code: T.String(), message: T.String(), request_id: uuid }) });
const replies: Record<string, TSchema> = {
  '/health': T.Object({ status: T.String(), demo: T.Boolean(), eval: T.Boolean() }),
  '/api/eval/actors': T.Object({
    riders: T.Array(T.Object({ ...account, capacity: T.Integer() })),
    restaurants: T.Array(T.Object(account)),
    customers: T.Array(T.Object(account)),
  }),
  '/api/payments/webhook': T.Object({ order_id: uuid, paid: T.Boolean() }),
  '/api/orders': order,
  '/api/orders/:id/status': order,
  '/api/orders/:id': T.Object(live),
  '/api/orders/:id/track': T.Object({ type: T.Literal('tracking'), ...live }),
  '/api/riders/:id/location': T.Object({ online: T.Boolean(), seen_at: time }),
  '/api/riders/:id/offers': T.Object({
    offers: T.Array(
      T.Object({
        order_id: uuid,
        offer_id: uuid,
        expires_at: time,
        distance_m: T.Integer(),
        radius_m: T.Integer(),
        batched: T.Boolean(),
      }),
    ),
  }),
  '/api/riders/:id/offers/:offerId/accept': T.Object({ ...common, order_id: uuid, offer_id: uuid }),
  '/api/riders/:id/route': T.Object({
    rider_id: uuid,
    stops: T.Array(
      T.Object({
        type: T.String({ enum: ['pickup', 'dropoff'] }),
        order_ids: T.Array(uuid),
        location: point,
      }),
    ),
  }),
  '/api/support/ask': T.Object({
    order_id: uuid,
    status,
    intent: T.String(),
    answer: T.String(),
    eta_seconds: T.Integer(),
    delay_reason: T.String(),
    tool_calls: T.Array(T.String()),
    as_of: time,
  }),
  '/api/admin/orders/:id': T.Object({
    order: T.Object(live),
    delay_reason: T.String(),
    events: T.Array(
      T.Object({
        seq: T.String(),
        kind: T.String(),
        status,
        happened_at: time,
      }),
    ),
  }),
};
const exampleId = '7c6effd3-fc15-4b31-85db-bd69272f6c3a';
const examples: Record<string, unknown> = {
  '/api/eval/actors': {
    riders: 2,
    restaurants: 1,
    customers: 1,
    near: { lat: 12.9716, lng: 77.5946 },
    rider_capacity: 2,
  },
  '/api/orders': {
    restaurant_id: exampleId,
    items: [{ name: 'Dosa', quantity: 2, unit_price: 95 }],
    delivery_location: { lat: 12.9792, lng: 77.6084 },
  },
  '/api/orders/:id/status': { status: 'ACCEPTED' },
  '/api/riders/:id/location': { lat: 12.972, lng: 77.595 },
  '/api/payments/webhook': {
    id: 'evt_001',
    type: 'payment.succeeded',
    data: { order_id: exampleId, amount: 190 },
  },
  '/api/support/ask': { order_id: exampleId, question: 'Why is it late?' },
};
// Apply documentation examples only to the generated spec. Request validators
// continue to use the same TypeBox schemas registered on the application.
export const documentRoute: SwaggerTransform = ({ schema, url }) => {
  const success = replies[url];
  if (!success) return { schema, url };
  const response: Record<string, unknown> = {
    200: success,
    default: {
      description: 'Request failed. The code is stable across requests.',
      content: { 'application/json': { schema: error } },
    },
  };
  if (url === '/api/orders')
    response[201] = { ...order, description: 'Created. A matching retry returns 200.' };
  if (url.endsWith('/track'))
    response[200] = {
      description: 'Each data frame contains a JSON snapshot.',
      content: { 'text/event-stream': { schema: success } },
    };
  const patch = examples[url] ? { body: { ...(schema.body as object), example: examples[url] } } : {};
  return { url, schema: { ...schema, ...patch, response } };
};
