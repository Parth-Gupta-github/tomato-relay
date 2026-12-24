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
| Integration suite | 13 passed, including 24 parallel creation retries, 12 competing webhook deliveries, 32 competing accepts, a second worker pool, lock wait past expiry, fleet isolation, cancellation, batching, surge, rate limits and SSE. |
| Wall clock | Late acceptance rejected and second rider assigned after 30.405 s. At 61 s of silence tracking was offline and support returned `RIDER_OFFLINE`. A heartbeat restored it. |
| Browser | Headless Chrome completed payment through delivery, asked both questions, inspected events, changed speed, tested zoom, replayed and loaded Swagger. Widths of 320, 390, 760, 820 and 1280 px had no horizontal overflow. |
| Packaging | Compose configuration validated. A clean install passed tests and served the root, docs JSON, health and font assets after development dependencies were pruned. |
| Dependency scan | `npm audit` reported zero known vulnerabilities at verification time. |

**Still to verify on the deployment** — build the image, check the public URL in a fresh browser, run the same signed deadline and load tests, and confirm billing and uptime through the judging period. Never point these scripts at an unrelated service.
