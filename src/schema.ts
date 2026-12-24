import { Type as T, type Static } from '@sinclair/typebox';
import { statuses } from './domain.js';
export const uuid = T.String({ format: 'uuid' });
export const idParams = T.Object({ id: uuid });
export const coordinates = {
  lat: T.Number({ minimum: -90, maximum: 90 }),
  lng: T.Number({ minimum: -180, maximum: 180 }),
};
export const point = T.Object(coordinates);
export const evalBody = T.Object(
  {
    riders: T.Integer({ minimum: 0, maximum: 500 }),
    restaurants: T.Integer({ minimum: 0, maximum: 200 }),
    customers: T.Integer({ minimum: 0, maximum: 1000 }),
    near: point,
    rider_capacity: T.Integer({ minimum: 1, maximum: 10, default: 2 }),
  },
  { additionalProperties: false },
);
export type Provision = Static<typeof evalBody>;
const money = T.Number({ exclusiveMinimum: 0, maximum: 99999999, multipleOf: 0.01 });
const qty = T.Integer({ minimum: 1, maximum: 500 });
const item = T.Object({
  name: T.Optional(T.String({ minLength: 1, maxLength: 100 })),
  item_id: T.Optional(T.String({ maxLength: 100 })),
  quantity: T.Optional(qty),
  qty: T.Optional(qty),
  unit_price: T.Optional(money),
  price: T.Optional(money),
});
export const createBody = T.Object(
  {
    restaurant_id: uuid,
    items: T.Optional(T.Array(item, { minItems: 1, maxItems: 100 })),
    total: T.Optional(money),
    delivery_location: T.Optional(point),
    delivery_lat: T.Optional(coordinates.lat),
    delivery_lng: T.Optional(coordinates.lng),
  },
  {
    description:
      'Use items with quantity and unit_price, or supply a total for a pre-priced mock order. Amounts in INR, up to two decimals. Delivery defaults to the customer location.',
  },
);
export type CreateInput = Static<typeof createBody>;
export const statusBody = T.Object(
  { status: T.Union(statuses.map((x) => T.Literal(x))) },
  { additionalProperties: false },
);
export const paymentBody = T.Object({
  id: T.String({ minLength: 1, maxLength: 160 }),
  type: T.Literal('payment.succeeded'),
  data: T.Object({ order_id: uuid, amount: money }),
});
export type Payment = Static<typeof paymentBody>;
export const askBody = T.Object({
  order_id: uuid,
  question: T.String({ minLength: 1, maxLength: 500, pattern: '\\S' }),
});
