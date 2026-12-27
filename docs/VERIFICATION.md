# Verification log

## Public deployment

On 27 December 2026 the [simulator](https://tomato-relay.onrender.com/), [health check](https://tomato-relay.onrender.com/health), [Swagger UI](https://tomato-relay.onrender.com/docs), [OpenAPI specification](https://tomato-relay.onrender.com/docs/json) and `/live` returned HTTP 200 over HTTPS. The readiness check queried PostgreSQL and reported `{"status":"ok","demo":true,"eval":true}`.

### 300 orders and 100 moving riders

The public Render service and Neon database handled two synthetic runs from an external client. Both used a warm service, ten restaurants, rider capacity two and accelerated pickup and delivery. The first run sent location updates only between offer polls. Slow polls delayed pings, so the repeat run used an independent five-second timer. The application stayed the same.

| Measured from the client | Initial run | Independent location timer |
| --- | ---: | ---: |
| Orders created, assigned and delivered | 300 / 300 / 300 | 300 / 300 / 300 |
| Duplicate accepts rejected | 300 | 300 |
| Double assignments observed | 0 | 0 |
| Peak rider load / capacity | 2 / 2 | 2 / 2 |
| Location requests | 600 | 1,000 |
| Total HTTP requests | 4,301 | 4,901 |
| READY request to acceptance, median | 6.339 s | 4.670 s |
| READY request to acceptance, p95 | 12.287 s | 7.108 s |
| READY request to acceptance, max | 14.156 s | 10.039 s |
| Elapsed time | 52.416 s | 49.241 s |

The repeat run measured the interval between successive location request starts for each rider. Across 900 intervals the median was 5.002 s, p95 was 6.086 s and the maximum was 6.685 s. Each batch uses at most 16 concurrent location requests. Timing includes network latency and client polling. These are individual observations. They do not measure a cold start, guarantee uptime or predict a separate evaluator's results.

### Functional checks

- Headless Chrome completed a delivery, asked both support questions, inspected the event panel, zoomed the map, started a replay and loaded Swagger. The page fit all five tested viewport widths from 320 to 1280 px.
- The nearest rider's late acceptance returned HTTP 409. The second rider accepted 32.462 s after the test started placing the order. After 61 seconds of silence, support classified the rider as offline. A heartbeat restored availability and the rider completed delivery.
- A separate API check returned the original order on a same-key retry and rejected a conflicting payload. Another customer could not read the order, track it or query support. The restaurant could not skip directly to READY or accept before payment.
- Changing the signed request bytes or using a stale timestamp produced HTTP 401. The valid mock payment succeeded once and replay returned 409.
- Two orders shared a pickup with two drop-offs. A customer SSE stream showed the ETA falling from 474 to 97 seconds as the rider approached, then reaching zero on delivery. The stream closed and the completed route was empty.

To repeat the hosted browser, deadline and load checks, follow the [deployment guide](FREE_DEPLOYMENT.md#3-verify-the-public-link). Each run writes synthetic orders and consumes hosting quotas.

## Local environment

Local runs on 24 December 2026 used Node.js 22.18.0, PostgreSQL 17, three dispatch loops, a 20-connection application pool and a dedicated LISTEN connection. Requests traveled over loopback. The test runner used a separate database.

## End-to-end workload

| Metric | Default run | Evaluation-sized burst |
| --- | ---: | ---: |
| Moving riders | 100 | 100 |
| Orders placed, assigned and delivered | 200 | 300 |
| Concurrent duplicate accepts rejected | 200 | 300 |
| Double assignments observed | 0 | 0 |
| Peak load per rider / capacity | 2 / 2 | 2 / 2 |
| Location requests | 200 | 400 |
| Total HTTP requests | 4,301 | 8,301 |
| READY request to accepted, p50 | 500 ms | 790 ms |
| READY request to accepted, p95 | 785 ms | 8,314 ms |
| READY request to accepted, max | 1,205 ms | 10,309 ms |
| Total elapsed | 8.17 s | 17.703 s |

[The simulator](../scripts/simulate.ts) issues orders with bounded parallelism, sends signed mock payments, moves riders, polls inboxes and races two accepts for each offer. It checks the winner, active rider load and final order owner. It fails if 120 seconds elapse before all deliveries finish. Pickup and delivery are accelerated. The 300-order burst exceeds the fleet's 200 slots, so later orders wait for released capacity. Durations include the polling interval and API latency.

An early run logged redundant open-offer inserts, rejected by the unique index. The fix locked the rescheduled job alongside the order. The 300-order results above are from the repeat run after that change with zero server errors observed.

## Reproduce

After setup, start the API, run `npm ci` on the client machine and use the same mock signing secret on both sides. Give each concurrent test runner its own database. Two simultaneous temporary schemas in the same database can conflict when one creates the database-wide `earthdistance` extension in its own schema. This blocked a local run on 27 December. Running the suite alone passed all 18 checks. In PowerShell, run the following from the repository root.

```powershell
npm run check
npm test
npm run simulate
$env:ORDERS = '300'
npm run simulate
npm run test:deadlines
npm run test:browser
```

| Check | Local result |
| --- | --- |
| TypeScript and build | Source, tests and scripts passed type checking. Fresh installation compiled. |
| Automated suite | 18 passed on 27 December, including quoted and malformed URL handling, pooled/direct connection routing, TLS, 24 parallel creation retries, 12 competing webhook deliveries, 32 competing accepts, a second worker pool, lock wait past expiry, fleet isolation, cancellation, batching, surge, rate limits, idle-worker wakeups and SSE. |
| Wall clock | Late acceptance rejected and second rider assigned after 30.405 s. At 61 s of silence tracking was offline and support returned `RIDER_OFFLINE`. A heartbeat restored it. |
| Browser | Headless Chrome completed payment through delivery, asked both questions, inspected events, changed speed, tested zoom, replayed and loaded Swagger. Widths of 320, 390, 760, 820 and 1280 px had no horizontal overflow. |
| Packaging | Compose configuration validated. A clean install passed tests and served the root, docs JSON, health and font assets after development dependencies were pruned. |
| Dependency scan | `npm audit` reported zero known vulnerabilities at verification time. |

## Free configuration check

The [Blueprint](../render.yaml) passed validation against [Render's JSON Schema](https://render.com/schema/render.yaml.json). A local process using its worker and pool settings delivered 300 orders with 100 moving riders in 20.402 seconds. It rejected 300 duplicate accepts with zero observed double assignments or server errors. The browser and wall-clock checks also passed. The idle test observed zero database pool acquisitions during four consecutive `/live` probes after workers finished scanning the empty queue.

These results use local CPU and PostgreSQL. The [public results](#public-deployment) include the Render and Neon network path.

## Neon verification on 27 December 2026

The PostgreSQL-only policy matched the linked production branch. After `neon deploy` refreshed the local environment, `npm run build` succeeded. The first local integration run failed at startup because the local test cluster was stopped. Restarting it restored the suite.

With the Fastify process on loopback and PostgreSQL on Neon, `npm run test:neon` completed a synthetic delivery. A direct connection checked the migration and confirmed the final rows written by the pooled API.

```text
PASS  Direct Neon migration check and pooled API readiness
PASS  Signed payment, READY queue, rider offer and acceptance
PASS  Authenticated SSE movement, ETA and grounded support
PASS  Persisted DELIVERED in Neon, 1 payment, 1 winner, 0 slots held, 0 pending jobs
```

The driver warned about future TLS defaults during this run. The application now selects `sslmode=verify-full` explicitly for both Neon connections. After a rebuild and restart, the pooled and direct connections reached the same database, and a notification sent through the pool reached a direct LISTEN session. Local HTTP requests to `/`, `/live`, `/health`, `/docs` and `/docs/json` all returned 200. Public HTTP hosting is a separate verification step.

## Render startup regression on 27 December 2026

The first Render build succeeded. Startup failed when the URL field included literal quotes. A synthetic credential reproduced the failure locally. After the fix, the production build started with both URLs double-quoted, migrated a temporary local PostgreSQL schema and served all five paths above with HTTP 200. Six malformed startup cases across the two fields produced field-specific errors without the synthetic credential or connection string in stdout or stderr. The [public deployment](#public-deployment) subsequently passed its HTTP checks.
