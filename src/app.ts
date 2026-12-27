import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyRequest } from 'fastify';
import jwt from '@fastify/jwt';
import limit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUI from '@fastify/swagger-ui';
import files from '@fastify/static';
import { Type as T } from '@sinclair/typebox';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { Pool } from 'pg';
import { type Config } from './config.js';
import { demoActors, provision } from './actors.js';
import { AppError, allow, fail, ownRider, type Actor } from './domain.js';
import { createOrder, transition } from './orders.js';
import { accept, inbox, ping, startWorkers } from './dispatch.js';
import { pay, verifyPayment, signPayment } from './payments.js';
import { ask, classifyDelay } from './support.js';
import { documentRoute } from './openapi.js';
import { Gateway, snapshot, routeFor } from './tracking.js';
import {
  askBody,
  createBody,
  evalBody,
  idParams,
  paymentBody,
  point,
  statusBody,
  uuid,
} from './schema.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: Actor;
    user: Actor & { exp: number };
  }
}
declare module 'fastify' {
  interface FastifyRequest {
    rawPayment?: Buffer;
  }
}
const auth = [{ bearerAuth: [] }];
const info = (tag: string, summary: string) => ({ tags: [tag], summary, security: auth });
export async function buildApp(config: Config, db: Pool, options = { workers: true, logger: true }) {
  const app = Fastify({
    logger: options.logger,
    bodyLimit: 64 * 1024,
    trustProxy: (_addr: string, hop: number) => hop < config.proxyHops,
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false, multipleOfPrecision: 8 } },
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    genReqId: () => randomUUID(),
  }).withTypeProvider<TypeBoxTypeProvider>();
  const log = (err: unknown) => app.log.error({ err }, 'Relay background task failed');
  const gateway = new Gateway(db, config.directUrl, log);
  let workers: ReturnType<typeof startWorkers> | undefined;
  await app.register(jwt, {
    secret: config.jwt,
    sign: { expiresIn: '24h', iss: 'tomato-relay' },
    verify: { allowedIss: 'tomato-relay', algorithms: ['HS256'] },
  });
  await app.register(limit, {
    hook: 'preHandler',
    max: 1200,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.sub ?? req.ip,
    errorResponseBuilder: () =>
      new AppError(429, 'RATE_LIMITED', 'Too many requests. Retry after the current window.'),
  });
  await app.register(swagger, {
    transform: documentRoute,
    openapi: {
      info: {
        title: 'Tomato Relay',
        version: '1.0.0',
        description:
          'Create actors, authorize with a returned JWT, place an order, sign a payment, then accept and mark ready. Poll rider offers and accept within 30 seconds. Tracking uses a Bearer-authenticated SSE stream.',
      },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } },
      },
    },
  });
  await app.register(swaggerUI, {
    routePrefix: '/docs',
    uiConfig: { docExpansion: 'list', deepLinking: true },
  });
  app.setErrorHandler(
    (err: Error & { statusCode?: number; validation?: unknown; code?: string }, req, reply) => {
      const status = err.statusCode ?? 500;
      if (status >= 500) log(err);
      const code =
        err instanceof AppError
          ? err.code
          : status === 400
            ? 'INVALID_INPUT'
            : status === 429
              ? 'RATE_LIMITED'
              : status === 415
                ? 'UNSUPPORTED_MEDIA_TYPE'
                : status === 413
                  ? 'BODY_TOO_LARGE'
                  : 'INTERNAL_ERROR';
      const message = status >= 500 ? 'Unexpected server error.' : err.message;
      return reply.code(status).send({ error: { code, message, request_id: req.id } });
    },
  );
  app.setNotFoundHandler((req, reply) =>
    reply
      .code(404)
      .send({ error: { code: 'NOT_FOUND', message: 'Route not found.', request_id: req.id } }),
  );
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'no-referrer');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });
  const sign = (actor: Actor) => app.jwt.sign(actor);
  async function authenticate(req: FastifyRequest) {
    try {
      await req.jwtVerify();
    } catch {
      fail(401, 'UNAUTHORIZED', 'Supply a valid Bearer token.');
    }
  }
  app.get(
    '/health',
    { schema: { tags: ['Service'], summary: 'Readiness and enabled demo features' } },
    async () => {
      await db.query('SELECT 1');
      return { status: 'ok', demo: config.demo, eval: config.eval };
    },
  );
  // Host probes must not wake a sleeping database. /health still tests readiness.
  app.get('/live', { schema: { hide: true }, config: { rateLimit: false } }, async () => ({
    status: 'ok',
  }));
  if (config.eval)
    app.post(
      '/api/eval/actors',
      {
        config: { rateLimit: { max: 30 } },
        schema: {
          tags: ['Evaluation'],
          summary: 'Issue test actors in a new, isolated fleet near a location',
          body: evalBody,
        },
      },
      (req) => provision(db, req.body, sign),
    );

  if (config.demo)
    app.post(
      '/api/demo/session',
      { schema: { hide: true }, config: { rateLimit: { max: 15 } } },
      async () => {
        // The browser receives a dedicated fleet and no payment signing material.
        const {
          customers: [customer],
          restaurants: [restaurant],
          riders: [rider],
        } = await demoActors(db, sign);
        const order = await createOrder(db, app.jwt.verify<Actor>(customer.token), randomUUID(), {
          restaurant_id: restaurant.id,
          items: [{ name: 'Margherita pizza', quantity: 1, unit_price: 349 }],
          delivery_location: { lat: 12.9792, lng: 77.6084 },
        });
        const raw = JSON.stringify({
          id: randomUUID(),
          type: 'payment.succeeded',
          data: { order_id: order.order.id, amount: order.order.total },
        });
        const response = await app.inject({
          method: 'POST',
          url: '/api/payments/webhook',
          payload: raw,
          headers: {
            'content-type': 'application/json',
            'x-signature': signPayment(config.webhook, raw),
          },
        });
        if (response.statusCode !== 200) fail(500, 'DEMO_PAYMENT_FAILED', 'Could not provision demo.');
        return { customer, restaurant, rider, order_id: order.order.id };
      },
    );

  await app.register(async (instance) => {
    const webhook = instance.withTypeProvider<TypeBoxTypeProvider>();
    webhook.removeContentTypeParser('application/json');
    webhook.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, raw, done) => {
      req.rawPayment = Buffer.from(raw);
      webhook.getDefaultJsonParser('error', 'error')(req, raw.toString('utf8'), done);
    });
    webhook.post(
      '/api/payments/webhook',
      {
        schema: {
          tags: ['Payments'],
          summary: 'Verify and settle exactly one payment',
          description:
            'Sign the literal timestamp, a dot and the unmodified JSON bytes using HMAC-SHA256. Timestamp tolerance is 300 seconds. Replays return 409.',
          headers: T.Object({
            'x-signature': T.String({ description: 't=<Unix seconds>,v1=<hex MAC>' }),
          }),
          body: paymentBody,
        },
        preValidation: async (req) =>
          verifyPayment(config.webhook, req.rawPayment ?? Buffer.alloc(0), req.headers['x-signature']),
      },
      (req) => pay(db, req.body),
    );
  });

  await app.register(async (instance) => {
    const api = instance.withTypeProvider<TypeBoxTypeProvider>();
    api.addHook('onRequest', authenticate);
    api.post(
      '/api/orders',
      {
        schema: {
          ...info('Orders', 'Place a customer order'),
          headers: T.Object({
            'idempotency-key': T.String({ minLength: 1, maxLength: 128, pattern: '\\S' }),
          }),
          body: createBody,
        },
      },
      async (req, reply) => {
        const result = await createOrder(db, req.user, req.headers['idempotency-key'], req.body);
        return reply.code(result.created ? 201 : 200).send(result.order);
      },
    );
    api.post(
      '/api/orders/:id/status',
      {
        schema: {
          ...info('Orders', 'Apply a permitted status transition'),
          params: idParams,
          body: statusBody,
        },
      },
      async (req) => {
        const order = await transition(db, req.user, req.params.id, req.body.status);
        // Only signal after COMMIT. Matching stays entirely in the background loops.
        if (config.parkIdleWorkers && order.status === 'READY') workers?.wake();
        return order;
      },
    );
    api.get(
      '/api/orders/:id',
      { schema: { ...info('Orders', 'Read order and ETA'), params: idParams } },
      (req) => snapshot(db, req.params.id, req.user),
    );
    api.get(
      '/api/orders/:id/track',
      {
        schema: {
          ...info('Tracking', 'Stream order snapshots over SSE'),
          params: idParams,
          description:
            'Use fetch or curl -N with Authorization. One JSON snapshot per data frame. Reconnect for current state. Stream closes at delivery or cancellation.',
          produces: ['text/event-stream'],
        },
        config: { rateLimit: { max: 60 } },
      },
      async (req, reply) => {
        allow(req.user, 'customer', 'admin');
        await snapshot(db, req.params.id, req.user);
        reply.hijack();
        reply.raw.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        reply.raw.write('retry: 2000\n\n');
        gateway.subscribe(req.params.id, reply.raw, req.user.exp * 1000);
      },
    );
    api.post(
      '/api/riders/:id/location',
      {
        schema: { ...info('Riders', 'Update location for 60 seconds'), params: idParams, body: point },
        config: { rateLimit: { max: 180 } },
      },
      (req) => {
        ownRider(req.user, req.params.id);
        return ping(db, req.user.sub, req.body);
      },
    );
    api.get(
      '/api/riders/:id/offers',
      { schema: { ...info('Riders', 'List actionable offers'), params: idParams } },
      (req) => {
        ownRider(req.user, req.params.id);
        return inbox(db, req.user.sub);
      },
    );
    api.post(
      '/api/riders/:id/offers/:offerId/accept',
      {
        schema: {
          ...info('Riders', 'Accept a live offer'),
          params: T.Object({ id: uuid, offerId: uuid }),
        },
      },
      (req) => {
        ownRider(req.user, req.params.id);
        return accept(db, req.user.sub, req.params.offerId);
      },
    );
    api.get(
      '/api/riders/:id/route',
      { schema: { ...info('Riders', 'Get ordered pickups and deliveries'), params: idParams } },
      (req) => {
        ownRider(req.user, req.params.id);
        return routeFor(db, req.user.sub);
      },
    );
    api.post(
      '/api/support/ask',
      {
        schema: { ...info('Support', 'Ask about location or delays'), body: askBody },
        config: { rateLimit: { max: 60 } },
      },
      (req) => {
        allow(req.user, 'customer', 'admin');
        return ask(db, req.user, req.body.order_id, req.body.question);
      },
    );
    api.get(
      '/api/admin/orders/:id',
      {
        schema: {
          ...info('Operations', 'Inspect order history and delay classification'),
          params: idParams,
        },
      },
      async (req) => {
        allow(req.user, 'admin');
        const state = await snapshot(db, req.params.id, req.user);
        const { rows } = await db.query(
          'SELECT seq,kind,status,happened_at FROM order_events WHERE order_id=$1 ORDER BY seq',
          [req.params.id],
        );
        return { order: state, delay_reason: classifyDelay(state), events: rows };
      },
    );
  });
  await app.register(files, {
    root: fileURLToPath(new URL('../public/', import.meta.url)),
    prefix: '/assets/',
    wildcard: true,
  });
  app.get('/', { schema: { hide: true } }, (_, reply) => reply.sendFile('index.html'));
  gateway.start();
  if (options.workers) workers = startWorkers(db, config.workers, log, config.parkIdleWorkers);
  app.addHook('preClose', async () => {
    await workers?.stop();
    await gateway.close();
  });
  return app;
}
