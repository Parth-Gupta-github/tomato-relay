import type { Pool } from 'pg';
import type { Actor, Status } from './domain.js';
import { snapshot, type Tracking } from './tracking.js';

// Multinomial Naive Bayes selects read-only tools. User text never becomes a query
// or part of the response. Unknown vocabulary falls back to a status lookup.
const examples = {
  location: [
    'where is my order',
    'where is my food',
    'track my delivery',
    'what is the current status',
    'when will my meal arrive',
    'how far away is the driver',
    'what is my eta',
    'has it been picked up',
    'is the rider on the way',
    'can I get an update',
    'how long until delivery',
  ],
  delay: [
    'why is my order late',
    'why is it taking so long',
    'reason for the delay',
    'what went wrong',
    'my order is delayed',
    'food is still not here',
    'why have I been waiting',
    'why is the rider stuck',
    'delivery running behind schedule',
    'overdue order',
    'what is holding it up',
  ],
};
type Intent = keyof typeof examples;
function tokens(text: string) {
  return text.toLowerCase().match(/[a-z]+/g) ?? [];
}
const vocabulary = new Set(Object.values(examples).flatMap((lines) => tokens(lines.join(' '))));
function train(lines: string[]) {
  const words = tokens(lines.join(' '));
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return (input: string[]) =>
    input.reduce(
      (s, w) => s + Math.log(((counts.get(w) ?? 0) + 1) / (words.length + vocabulary.size)),
      0,
    );
}
const models = { location: train(examples.location), delay: train(examples.delay) };
export function classify(text: string): Intent {
  const input = tokens(text).filter((w) => vocabulary.has(w));
  return models.delay(input) > models.location(input) ? 'delay' : 'location';
}

export function classifyDelay(s: Tracking) {
  const age = (s.as_of.getTime() - s.updated_at.getTime()) / 1000;
  if (s.status === 'DELIVERED' || s.status === 'CANCELLED') return 'CLOSED';
  if (!s.paid) return 'PAYMENT_PENDING';
  if (s.status === 'PLACED') return 'AWAITING_RESTAURANT';
  if (s.status === 'ACCEPTED' && age > 720) return 'KITCHEN_OVERRUN';
  if (s.status === 'READY' && !s.rider_id)
    return s.offer_expires_at ? 'AWAITING_RIDER_RESPONSE' : 'MATCHING_RIDER';
  if (s.rider_id && !s.rider_online) return 'RIDER_OFFLINE';
  if (s.status === 'READY' && age > 600) return 'PICKUP_WAIT';
  if (s.status === 'PICKED_UP' && age > 1800) return 'EXTENDED_TRANSIT';
  return 'NO_CONFIRMED_DELAY';
}
const explanations: Record<ReturnType<typeof classifyDelay>, string> = {
  CLOSED: 'There is no active delivery.',
  PAYMENT_PENDING: 'Payment has not been confirmed yet.',
  AWAITING_RESTAURANT: 'The restaurant has not accepted the paid order yet.',
  KITCHEN_OVERRUN: 'Preparation has passed the 12-minute estimate.',
  AWAITING_RIDER_RESPONSE: 'A rider has an offer and has not accepted it yet.',
  MATCHING_RIDER: 'The dispatch queue is looking for an available rider.',
  RIDER_OFFLINE: 'The rider has not sent a location in the last minute. The estimate may be stale.',
  PICKUP_WAIT: 'Pickup is still pending more than 10 minutes after assignment.',
  EXTENDED_TRANSIT: 'More than 30 minutes have passed since pickup. The cause is unknown.',
  NO_CONFIRMED_DELAY: 'There is no confirmed delay in the order data.',
};

export async function ask(db: Pool, user: Actor, id: string, question: string) {
  const intent = classify(question);
  const calls: string[] = [];
  const tools = {
    get_order: async () => {
      calls.push('get_order');
      return snapshot(db, id, user);
    },
    get_tracking: (s: Tracking) => {
      calls.push('get_tracking');
      return { location: s.rider_location, eta: s.eta_minutes };
    },
    classify_delay: (s: Tracking) => {
      calls.push('classify_delay');
      return classifyDelay(s);
    },
  };
  const state = await tools.get_order();
  const { location, eta } = tools.get_tracking(state);
  const reason = tools.classify_delay(state);
  const messages: Record<Status, string> = {
    PLACED: state.paid
      ? 'Payment is confirmed. The restaurant has your order.'
      : 'Your order is placed. Payment is pending.',
    ACCEPTED: 'The restaurant is preparing your order.',
    READY: state.rider_id
      ? 'A rider is assigned and pickup is pending.'
      : 'Your food is ready and waiting for a rider.',
    PICKED_UP: 'The rider has picked up your order and is on the way.',
    DELIVERED: 'Your order was delivered.',
    CANCELLED: 'Your order was cancelled.',
  };
  const parts = [messages[state.status]];
  if (intent === 'delay' || reason === 'RIDER_OFFLINE') parts.push(explanations[reason]);
  else if (location)
    parts.push('Last rider position: ' + location.lat.toFixed(5) + ', ' + location.lng.toFixed(5) + '.');
  if (eta && state.paid && reason !== 'RIDER_OFFLINE')
    parts.push('Estimated arrival in ' + eta + ' min.');
  return {
    order_id: id,
    status: state.status,
    intent,
    answer: parts.join(' '),
    eta_seconds: state.eta_seconds,
    delay_reason: reason,
    tool_calls: calls,
    as_of: state.as_of,
  };
}
