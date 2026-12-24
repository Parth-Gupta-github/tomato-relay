# Railway deployment

The API, queue consumers and SSE gateway run in one **always-on** Node service. The second service is PostgreSQL. Keep both in the same Railway project and region. A working deployment needs a funded account, permission to read the GitHub repo and the evaluator's webhook secret.

## Provision

1. In Railway, create a project and add [PostgreSQL](https://docs.railway.com/guides/postgresql). Use a persistent volume. The database needs the bundled `cube` and `earthdistance` extensions. The migration installs them in that order. Use a database role allowed to create them or have the database owner install them before startup.
2. Add a service from the repository's `main` branch. Keep the repository root as its build context. Railway [detects the root Dockerfile](https://docs.railway.com/guides/dockerfiles). Leave the start command empty to use the image command. No pre-deploy migration command is required.
3. Configure these **application** variables. Keep values in Railway's variables panel. Do not commit an environment file.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Use **Add Reference** to select the PostgreSQL service's `DATABASE_URL`. Use the direct connection for LISTEN. |
| `JWT_SECRET` | Fresh cryptographically random value, at least 32 characters. All replicas use the same value. |
| `WEBHOOK_SECRET` | Paste the exact test secret from the Round 2 brief into Railway. It is intentionally absent from Git. |
| `ENABLE_EVAL` | `true` for the automated test hook |
| `ENABLE_DEMO` | `true` for the public simulator |
| `TRUST_PROXY_HOPS` | `1` if the service is only reachable through the trusted edge proxy |
| `HOST` | `0.0.0.0` |
| `WORKERS`, `POOL_SIZE` | Start with `3` and `20`. Reserve one extra connection per instance for LISTEN. |

4. Let Railway supply `PORT`. Set the [health check](https://docs.railway.com/guides/healthchecks) path to `/health`. Keep sleeping/serverless mode disabled so that pending jobs progress without HTTP traffic. Start with one replica. Redeploy after setting variables.
5. Use [public networking](https://docs.railway.com/guides/public-networking) to generate an HTTPS domain for the application. Keep PostgreSQL private. Confirm the public service remains funded and reachable through 31 January 2027.

## Verify on the public domain

Open a private browser window. Check the root simulator through delivery, `/docs`, `/docs/json` and `/health`. The health response must include `"eval":true` and `"demo":true`. Inspect the event stream for updated coordinates. An SSE response must arrive incrementally.

Use a local clone with development dependencies. Configure the **local** `WEBHOOK_SECRET` to match the test provider before running the signed tests. The scripts only send HMACs. Check your target domain before creating any test orders.

```powershell
$env:BASE_URL = 'https://YOUR-RAILWAY-DOMAIN'
npm run test:browser
npm run test:deadlines
$env:ORDERS = '300'
npm run simulate
```

The load test makes thousands of requests. Run it only against a deployment you control. Check that no background worker errors appeared. A slow client or long round trip can affect this end-to-end timing. The browser requires an installed Chrome, or set `BROWSER_CHANNEL=msedge`.

## Operations

- A failed migration prevents the server from listening. Check database permissions and extension availability before changing the app.
- Database-backed operations continue to be authoritative after a service restart. Check the oldest `dispatch_jobs.due_at` and `offers.state` if orders wait unexpectedly.
- The server automatically reconnects a failed listener. A periodic refresh keeps active SSE subscriptions current between notifications.
- The webhook secret is shared with evaluators, prices are supplied by mock clients, and the actor factory is public when enabled. Keep this environment isolated from real orders, customer data and payment credentials.
- After evaluation, disable both sandbox routes, rotate credentials and add account provisioning before any real use.
