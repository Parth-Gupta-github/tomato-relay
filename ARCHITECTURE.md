# Architecture

Tomato Relay runs a Fastify API, independent asynchronous dispatch loops and an SSE gateway in one Node.js process. PostgreSQL owns the decisions that have to survive restarts. The HTTP handler that marks food ready never searches for a rider.

```mermaid
flowchart LR
  C[Customer] -->|JWT| HTTP[Fastify order API]
  R[Restaurant] -->|ACCEPTED and READY| HTTP
  P[Payment provider] -->|HMAC over raw bytes| HTTP
  D[Rider] -->|Pings and accept| HTTP
  HTTP -->|Transaction| DB[(PostgreSQL)]
  DB --- Q[dispatch_jobs]
  Q -->|Claim due order and job| W[Dispatch workers]
  W -->|GiST nearest search| POS[positions]
  W -->|Reserve slot and create offer| DB
  HTTP -->|Upsert latest ping| POS
  DB -->|NOTIFY on commit| G[SSE gateway]
  G -->|Read current snapshot| DB
  G -->|Authenticated stream| C
  C -->|Order question| S[Support tools]
  S -->|Ownership checked read| DB
```

## Data model

| Relation | Invariant or access path |
| --- | --- |
| `actors` | UUID, role, fleet, coordinates and immutable rider capacity. Each actor request gets a separate fleet. |
| `rider_slots` | The insert trigger creates exactly `capacity` numbered rows for a rider. The application exposes no capacity mutation. |
| `positions` | Primary key on rider ID, one current coordinate and server timestamp. GiST expression index on `ll_to_earth(lat,lng)`. |
| `orders` | Current snapshot, exact total, paid and assigned timestamps, and one rider reference. Unique customer and idempotency key. Check constraints require payment after placement and an assigned rider for pickup or delivery. |
| `payment_events` | Global event ID primary key and unique order ID prevent two payments. |
| `dispatch_jobs` | One pending job per order, indexed by the next due time. Jobs survive process restarts. |
| `offers` | History with expiry, rider and distance. Two partial unique indexes permit one open offer and one accepted winner per order. |
| `reservations` | Order primary key and unique rider/slot pair. Foreign keys bind the reservation to a real slot and its specific offer, order and rider. |
| `order_events` | Sequenced business events for operations. Location samples overwrite the latest position and do not inflate this log. |

[Schema and indexes](db/001_dispatch.sql) · [Migration and transaction helper](src/db.ts)

## 1. Place and pay

The customer JWT supplies the customer ID. The API checks the restaurant's fleet, normalizes items and coordinates, and hashes the effective request. An insert uses `ON CONFLICT DO NOTHING`. On conflict, a second statement reads a fresh READ COMMITTED snapshot of the winning row. Matching parameters return its current representation. A different request under the same key fails.

The webhook route keeps the original bytes before JSON parsing. It checks timestamp skew, a 32-byte HMAC with a constant-time comparison, the expected event shape and the exact order amount. A transaction locks the order, inserts the provider event and records payment. A duplicate cannot apply a second effect. The restaurant explicitly accepts a paid order.

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED: Paid and restaurant accepts
  ACCEPTED --> READY: Enqueue in same transaction
  READY --> PICKED_UP: Assigned rider collects
  PICKED_UP --> DELIVERED: Assigned rider completes
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  READY --> CANCELLED: Restaurant or admin
  CANCELLED --> [*]
  DELIVERED --> [*]
```

An offer acceptance sets `rider_id` and `assigned_at` while the order remains `READY`. Pickup is a separate action. Delivery and cancellation release reservations in the order transaction. Cancellation also resolves any open offer and removes the pending job.

## 2. Dispatch and concurrency

[Worker and accept code](src/dispatch.ts) · [Transition code](src/orders.ts)

1. The restaurant changes the status to `READY`. The status, event and due job commit together. An error rolls all three back.
2. A worker claims a due row with `FOR UPDATE OF o,j SKIP LOCKED`. Locking the job as well as the order makes a competing reader recheck a rescheduled job. A blocked order does not stall the next worker.
3. The worker expires any elapsed offer and releases its slot. That rider is excluded for 60 seconds from the expired deadline on that order, so the next eligible rider gets a chance.
4. An indexed bounding box limits the candidates. Exact spherical distance rejects points outside the radius. The nearest online rider with a free slot in this fleet wins, with UUID as a deterministic tiebreaker. Workers skip a rider currently locked by another dispatch transaction. A fresh statement rechecks free slots under the rider lock.
5. The worker inserts an offer, reserves a numbered slot and sets the job's next wake time to the offer deadline. If no rider qualifies, retry delay grows from 250 ms to a maximum of 2.5 seconds. By default an idle worker checks the queue every 100 ms.
6. The rider accepts under the order lock. PostgreSQL rechecks the rider, reservation, open state, recent location and `expires_at > clock_timestamp()`. Acceptance assigns the order and removes the queue job. The reservation stays until delivery or cancellation.

**Why races are safe.** A customer order can own at most one reservation. A real rider slot can serve at most one reservation. A newly issued offer already consumes capacity, so accepting does not depend on a stale count. Unique indexes enforce the last line of defense. A worker crash before commit rolls back its work. A crash after commit leaves a durable deadline for another worker.

**What if the rider arrives late?** The database clock is read after acquiring the order lock. A request can reach HTTP before expiry and still fail after waiting for that lock. It receives 409 even if a worker has not yet cleaned up the old offer. The integration suite covers both paths.

**Surge and batching.** Search starts at 3 km. Five or more waiting orders at the same restaurant, or a 15-second wait, expands it to 6 km. At 45 seconds the cap becomes 10 km. A second order from the same shop with a destination within 1.5 km of another ready order on that rider is flagged as a batch. The route endpoint merges shared pickups and greedily selects the nearest feasible next stop. Capacity still governs other assignments. Route order is advisory.

### Single-instance deployment on free compute

The [Render Blueprint](render.yaml) uses `PARK_IDLE_WORKERS=true`. Workers scan durable jobs at startup. After a scan finds no due job, the worker reads the next deadline from PostgreSQL and sets a timer. With an empty queue it waits without polling. A committed READY transition wakes local workers. A generation counter catches a wake signal that arrived during the database reads. A failed scan retries after 750 ms.

This optimization assumes all new jobs enter through one running API process. Leave the flag off when multiple processes produce jobs. If the host suspends the entire process, queued work resumes on startup. A liveness probe at `/live` avoids waking a serverless database. Use `/health` to check readiness including PostgreSQL.

## 3. Location and live tracking

One SQL statement upserts the latest coordinates and notifies only orders in `READY` or `PICKED_UP` assigned to the rider. A rider goes offline when the server timestamp is at least 60 seconds old. Eligibility uses that predicate directly. An offline assigned rider remains responsible for the delivery, and support flags missing telemetry. There is no automatic transfer of food already collected.

With five-second pings, 100 continuously active riders generate about **20 writes/s**. At 10,000 riders that becomes **2,000 writes/s**. These are arithmetic arrival rates, not measured database capacity. Each moved coordinate incurs index and WAL work. Use a realistic spatial distribution and inspect write latency, autovacuum and query plans before scaling. A separate ephemeral location store or a partitioned position table would be the first alternatives to benchmark.

Each API instance opens a dedicated PostgreSQL listener on the first subscription and releases it after the last stream closes. Transactions send only order IDs. The [gateway](src/tracking.ts) groups subscribers by order, coalesces notifications during reads and sends a fresh authorized snapshot. It refreshes about every five seconds and reconnects a failed listener. A slow consumer is disconnected on backpressure. The client reconnects for current state. Intermediate location frames may be skipped. Status history is available to admins.

The ETA converts spherical distance to estimated road distance with a 1.25 multiplier, divides by 6.11 m/s, then adds expected preparation, handover and 30 seconds of arrival overhead. Before pickup it includes the trip to the restaurant. After pickup it uses the rider-to-customer leg. The estimate excludes traffic and the other stops in a batch. A stale position is marked offline. Terminal orders return zero remaining seconds and no live rider coordinates.

## 4. Support, operations and boundaries

[Support](src/support.ts) trains a small multinomial Naive Bayes model at startup from labeled phrases with Laplace smoothing. The model predicts location or delay intent. A scoped order read supplies one consistent snapshot. Tracking and delay tools consume that same snapshot. The intent determines the explanation to render. Status and timing always come from the tools. The public route has no ability to issue writes through a question.

For example, a ready order without an assignment maps to `MATCHING_RIDER` or `AWAITING_RIDER_RESPONSE`. Other rules cover payment, kitchen overrun, offline riders, pickup waits and extended transit. A 12-minute preparation threshold is an operational estimate. These are observable conditions, not evidence of a particular external cause.

Per-process rate limits use the JWT subject for protected requests and client IP for public routes. The default is 1,200 requests per minute. Location is capped at 180 per minute, support and stream opens at 60, evaluation provisioning at 30, and demo creation at 15. A multi-instance installation should move limits to a shared store and cap active streams globally.

## 5. Trade-offs

The expected 50,000 orders/day average about 0.58 orders/s. Bursts, rider pings and the number of spectators matter more than this average. A single relational system keeps order changes, reservations, events and delayed work atomic. The cost is queue polling, update churn and a shared failure domain.

The evaluator environment intentionally permits mock prices and test actor creation. The demo creates a separate fleet per session. Test records persist until an operator retires the environment. A production service needs identity enrollment, catalog pricing, refunds, fleet lifecycle management, retention controls and operational alerts on job age, payment failures and queue depth. The database clock governs assignment deadlines. Keep the application clock synchronized for webhook timestamps.
