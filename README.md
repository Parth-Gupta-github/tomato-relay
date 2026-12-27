# Tomato Relay

A payment-gated food delivery API with a durable dispatch queue, capacity reservations and live customer tracking. The browser simulator runs a real order through the service, using a signed mock payment and an illustrated Bengaluru route.

**[Live simulator](https://tomato-relay.onrender.com/) · [API docs](https://tomato-relay.onrender.com/docs) · [Health](https://tomato-relay.onrender.com/health) · [OpenAPI JSON](https://tomato-relay.onrender.com/docs/json)**

The simulator starts a synthetic order on page load. Select **4× speed** to watch it through delivery. On Render Free, the first request after 15 idle minutes can take about a minute to wake the service.

**[Architecture](ARCHITECTURE.md) · [Verification](docs/VERIFICATION.md) · [Free deployment](docs/FREE_DEPLOYMENT.md) · [Code walkthrough](docs/WALKTHROUGH.md)**

![Dispatch simulator with a moving rider, changing ETA, order timeline and API event stream](docs/simulator.png)

## Run locally

Use Node.js 22.18+ and Docker Compose. From a new clone, run these commands.

```sh
npm run setup
docker compose up --build
```

Open the [simulator](http://localhost:3000), [Swagger UI](http://localhost:3000/docs), [OpenAPI JSON](http://localhost:3000/docs/json) or [health check](http://localhost:3000/health). Choose **4× speed** to see a delivery in about 15 seconds. Open **View all** to inspect individual API responses, or ask a question during the delivery.

`setup` generates random local secrets from [.env.example](.env.example) without replacing an existing `.env`. Compose binds the API to loopback on port 3000 and Postgres to loopback on 55438. It creates the disposable test database on the first database-volume initialization. Use `docker compose down` to stop the services and keep the database.

### Run Node directly

1. Run `npm ci`. Use `npm run setup` and `docker compose up -d db` for only the database, or supply your own PostgreSQL 17 instance with `cube` and `earthdistance` available.
2. For an existing database, copy [.env.example](.env.example) to `.env` and set `DATABASE_URL`, a separate `TEST_DATABASE_URL` ending in `_test`, a random `JWT_SECRET` of at least 32 characters, and a random `WEBHOOK_SECRET` of at least 12 characters. Use different values for the two secrets. `POSTGRES_PASSWORD` is only used by Compose.
3. Run `npm run dev` or `npm run build` followed by `npm start`. Startup applies pending migrations under a database advisory lock. `npm run migrate` also runs them independently.

The server reads `HOST`, `PORT`, `POOL_SIZE` and `WORKERS`. Set `ENABLE_EVAL=true` for evaluator accounts and `ENABLE_DEMO=true` for the root simulator. Both flags default to off when absent. Configure `TRUST_PROXY_HOPS=1` only behind one trusted proxy.

### Run the app against Neon

The checked-in `neon.ts` declares PostgreSQL only. After linking the intended branch, review the plan before applying it. `neon deploy` synchronizes Neon settings and pulls the connection strings. The Fastify server runs separately. Keep the local `.neon` link and both environment files private.

- `DATABASE_URL` carries ordinary queries and transactions through Neon’s pooler.
- `DATABASE_URL_UNPOOLED` connects directly for schema migrations and LISTEN. Both URLs must point to the same branch and database. A single direct URL works for local PostgreSQL.
- The server gives process variables precedence, then reads `.env.local`, then `.env`. The single-instance idle worker mode defaults on for Neon unless you override it. Set `PARK_IDLE_WORKERS=false` with multiple API instances.
- Run `npm run build` and `npm start`. Startup applies pending SQL migrations to the configured database. With the demo and evaluation flags enabled, run `npm run test:neon` in a second terminal using the same port. This creates one synthetic order and confirms payment, dispatch, SSE, support and final database state. The sample order and its history remain on the configured branch.
- Keep `TEST_DATABASE_URL` pointed at a separate disposable local database ending in `_test`. The integration suite overrides both connection paths to use that database.

## Test logins and API flow

There are no shared passwords. In Swagger, call **POST /api/eval/actors** with the example below. Copy the desired actor's token into **Authorize**. For direct HTTP, send `Authorization: Bearer <token>`. Each response creates a new isolated fleet. Create all actors for one scenario in the same call.

```json
{
  "riders": 2,
  "restaurants": 1,
  "customers": 1,
  "near": { "lat": 12.9716, "lng": 77.5946 },
  "rider_capacity": 2
}
```

The response contains `riders: [{id, token, capacity}]`, `restaurants: [{id, token}]` and `customers: [{id, token}]`. Actors start at `near`. Riders get one initial heartbeat. Tokens last 24 hours. An operator with the service's environment can run `npm run --silent admin` to mint a one-hour admin JWT. Keep it local. The public actor factory cannot mint admins.

| Step | Identity | Endpoint | Input or result |
| --- | --- | --- | --- |
| 1 | Customer | `POST /api/orders` | Set `Idempotency-Key` to a unique string. Use the order body below. |
| 2 | Mock provider | `POST /api/payments/webhook` | Sign the exact bytes. This confirms payment and leaves the order `PLACED`. |
| 3 | Restaurant | `POST /api/orders/:id/status` | Send `{"status":"ACCEPTED"}`, then `{"status":"READY"}`. |
| 4 | Rider | `POST /api/riders/:id/location` | Send `{"lat":12.972,"lng":77.595}` every five seconds. |
| 5 | Rider | `GET /api/riders/:id/offers` | Read `offers[].offer_id`, `order_id` and `expires_at`. |
| 6 | Rider | `POST /api/riders/:id/offers/:offerId/accept` | No body required. Accept within 30 seconds. |
| 7 | Rider | `GET /api/riders/:id/route` | Inspect combined pickups and ordered drop-offs. |
| 8 | Assigned rider | `POST /api/orders/:id/status` | Send `PICKED_UP`, continue location pings, then send `DELIVERED`. |
| Any time | Owner or admin | `GET /api/orders/:id` | Read totals, payment, status, assignment and ETA. The owning restaurant and assigned rider can also read. |
| Any time | Customer or admin | `GET /api/orders/:id/track` | Receive authenticated SSE snapshots. |
| Any time | Customer or admin | `POST /api/support/ask` | Send `{"order_id":"<uuid>","question":"Why is it late?"}`. |
| Any time | Admin | `GET /api/admin/orders/:id` | Read the reason code and chronological event history. |

### Create an order

```json
{
  "restaurant_id": "<restaurant UUID>",
  "items": [{ "name": "Dosa", "quantity": 2, "unit_price": 95 }],
  "delivery_location": { "lat": 12.9792, "lng": 77.6084 }
}
```

Amounts are INR with at most two decimals. Pricing sums integer hundredths and stores an exact decimal. For an already priced mock order, supply a positive `total` instead of `items`. If both are supplied they must agree. Delivery defaults to the customer position. The authenticated customer owns the order. A new order returns HTTP 201 with `id`, `status`, `total` and related fields. An identical retry returns the current order with 200. A changed request under the same key returns 409.

The customer can cancel when `PLACED` or `ACCEPTED`. The owning restaurant or admin can also cancel while `READY`. Pickup closes cancellation. Terminal orders cannot advance. This mock has no refund processor.

### Sign a test payment

Run from a local clone with the correct environment. Replace the order UUID and use the total from the order response. The evaluator deployment must use the **exact test secret in the brief**. Local setup generates a different secret.

```js
// Save locally as pay.mjs and run with node --env-file=.env pay.mjs
import { createHmac, randomUUID } from 'node:crypto'
const raw = JSON.stringify({
  id: randomUUID(),
  type: 'payment.succeeded',
  data: { order_id: '<order UUID>', amount: 190 }
})
const t = Math.floor(Date.now() / 1000)
const mac = createHmac('sha256', process.env.WEBHOOK_SECRET).update(t + '.' + raw).digest('hex')
const response = await fetch((process.env.BASE_URL || 'http://localhost:3000') + '/api/payments/webhook', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Signature': 't=' + t + ',v1=' + mac },
  body: raw
})
console.log(response.status, await response.json())
```

The server rejects malformed, forged or stale signatures with 401. Timestamps allow up to 300 seconds of skew. A duplicate event or second payment returns 409 without applying it again. A wrong amount returns 422. The simulator and [deadline check](scripts/deadlines.ts) automate the entire signing flow.

### Subscribe and ask for help

```sh
curl -N -H "Authorization: Bearer $CUSTOMER_TOKEN" "http://localhost:3000/api/orders/$ORDER_ID/track"
```

Each SSE `data:` frame is JSON with `type: "tracking"`, `status`, `rider_id`, `rider_online`, `rider_location`, `eta_seconds`, `eta_minutes`, `eta_at` and `as_of`. Reconnect for a fresh snapshot. Streams finish on cancellation, delivery or token expiry. In a browser use streaming `fetch` to send the authorization header. See [the demo client](public/demo.js).

Support uses local Naive Bayes intent classification and three read-only tools, `get_order`, `get_tracking` and `classify_delay`. The response includes the tool trace, status, ETA and delay code. No external model credentials are required. The classifier handles the two English intents in the brief. Unknown questions fall back to an order update. The answer never infers traffic or a specific cause from missing data.

All API errors use `{"error":{"code":"PAYMENT_REQUIRED","message":"…","request_id":"…"}}`. A 403 indicates a role or ownership failure. A 409 indicates a state, replay or reservation conflict. A 429 includes a retry window.

## Verification

Install dev dependencies with `npm ci`. Run the first two checks against a separate test database. Run the remaining commands against a running API with the evaluation and demo flags enabled.

```sh
npm run check
npm test
npm run simulate
npm run test:deadlines
npm run test:browser
```

The simulator defaults to 200 orders and 100 riders. Set `ORDERS=300` for the evaluation burst, or set `BASE_URL` for a deployment you control. Rider location updates run on their own five-second schedule. The output includes the measured intervals between requests for each rider. The browser script uses a new headless Chrome context. The [verification log](docs/VERIFICATION.md) gives measured results and limitations.

## Feature status

| Area | Implementation | Evidence |
| --- | --- | --- |
| M1–M2 | JWT roles, ownership checks, validation, idempotency, payment-gated lifecycle | Integration tests |
| M3–M4 | GiST proximity search, 60-second presence, queue, 30-second offers, capacity slots | Integration, wall-clock and load tests |
| M5 | SSE gateway, current rider position, approximate ETA | Chrome and HTTP streaming tests |
| M6 | Signed raw body, timestamp check, payment and event uniqueness | Concurrent replay and tampering tests |
| M7 | Local intent model, fact-bound tools, operations delay classification | Support and access tests |
| G1–G2 | Race tests and 200-order moving-fleet simulator | [Test source](test/relay.test.ts) and [simulator](scripts/simulate.ts) |
| Bonus | Combined pickups, demand-aware search radius, per-subject limits | Route, surge and 429 assertions |
| Hosting | Dockerfile, Compose, [Render and Neon](docs/FREE_DEPLOYMENT.md) and [optional Railway setup](docs/RAILWAY.md) | [Public HTTP, Chrome, timing and load checks](docs/VERIFICATION.md#public-deployment) |

## AI usage log

On 27 December 2026, Codex tested the public Render deployment, recorded the results and separated the simulator's location timer from offer polling after observing delayed updates over HTTPS.

On 27 December 2026, Codex assisted with Neon configuration, pooled and direct connection routing, TLS regression tests and verification of a synthetic delivery on Neon. It also reproduced the Render startup failure with synthetic credentials and tested the fix for quoted URLs and safe configuration errors.

On 24 December 2026, OpenAI Codex assisted with architecture selection, the TypeScript and SQL implementation, UI, documentation, and test execution. The test runs exposed an enum parameter mismatch, a worker race over a rescheduled job and mobile layout overflow. Each was corrected and retested. The runtime support model is a separate local classifier. Review [the walkthrough](docs/WALKTHROUGH.md) and the source before attesting to personal understanding.
