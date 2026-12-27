# Verification log

Local runs on 24 December 2026 used Node.js 22.18.0, PostgreSQL 17, three dispatch loops, a 20-connection application pool and a dedicated LISTEN connection. Requests traveled over loopback. The test runner used a separate database. No hosted performance is claimed.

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

[The simulator](../scripts/simulate.ts) issues orders with bounded parallelism, sends real signed payments, moves riders roughly every five seconds, polls inboxes and races two accepts for each offer. It checks the winner, active rider load and final order owner. It fails if 120 seconds elapse before all deliveries finish. Pickup and delivery are accelerated. The 300-order burst exceeds the fleet's 200 slots, so later orders wait for released capacity. Durations include the polling interval and API latency.

An early run logged redundant open-offer inserts, rejected by the unique index. The fix locked the rescheduled job alongside the order. The 300-order results above are from the repeat run after that change with zero server errors observed.

## Reproduce

After setup, start the API, run `npm ci` on the client machine and use the same mock signing secret on both sides. In PowerShell, run the following from the repository root.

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

These results use local CPU and PostgreSQL. Render CPU limits, cold starts, and network latency to Neon still need public verification. Follow the [deployment checks](FREE_DEPLOYMENT.md) on a service you control.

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

The first Render build succeeded. Startup failed when the URL field included literal quotes. A synthetic credential reproduced the failure locally. After the fix, the production build started with both URLs double-quoted, migrated a temporary local PostgreSQL schema and served all five paths above with HTTP 200. Six malformed startup cases across the two fields produced field-specific errors without the synthetic credential or connection string in stdout or stderr. This test used local PostgreSQL. The hosted service still needs a redeploy and a public check.
