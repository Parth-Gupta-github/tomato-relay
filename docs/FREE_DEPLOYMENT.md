# Free deployment with Render and Neon

This setup uses one [Render Free web service](https://render.com/hosting/docker) and one [Neon Free PostgreSQL project](https://neon.com/pricing). Both providers advertise a no-card free tier. Use new free accounts or workspaces without a payment method. Stop if either dashboard requests a card, a paid upgrade or a nonzero estimate.

## 1. Create the PostgreSQL database

1. Open the [Neon console](https://console.neon.tech/) and create a **Free** project named `tomato-relay`. Use PostgreSQL 17 and AWS Asia Pacific (Singapore) to keep it close to the web service.
2. Select **Connect** on the target branch. With **Connection pooling** enabled, use the URL with `-pooler` as `DATABASE_URL`. Turn pooling off to obtain `DATABASE_URL_UNPOOLED` for migrations and [LISTEN](https://neon.com/docs/connect/connection-pooling). Keep the same database and branch for both URLs and preserve the TLS options.
3. Both strings contain passwords. Enter them only in the corresponding secret fields below. If you already linked this project with the Neon CLI, use the same branch. There is no need to create another project. The app runs migrations on startup, including Neon's supported [cube](https://neon.com/docs/extensions/cube) and [earthdistance](https://neon.com/docs/extensions/earthdistance) extensions.

## 2. Deploy the repository

1. Open the [Render dashboard](https://dashboard.render.com/) in a free Hobby workspace. Choose **New → Blueprint**. Connect GitHub with access limited to the Tomato Relay repository. The repo can remain private during testing.
2. Select the `main` branch and the root [render.yaml](../render.yaml). Review the proposed resources. Expect **one Free web service** in Singapore. There is no separate worker, paid disk, cron job or Render database.
3. Set `DATABASE_URL` to the pooled Neon URL and `DATABASE_URL_UNPOOLED` to the direct URL. In each Render **Value** field paste just one connection string, starting with `postgresql://`. Omit surrounding quotes, the variable name and any adjacent lines from `.env`. Set `WEBHOOK_SECRET` to the exact payment webhook test value in the competition brief, also without quotes. Render generates `JWT_SECRET` separately. Keep the local `.env` private.
4. Confirm a zero cost estimate and apply the Blueprint. The root Dockerfile builds the app. The service listens on Render's assigned port. Code auto-deploys are off to conserve build minutes. To roll out a later commit, select **Manual Deploy → Deploy latest commit**.
5. If the Blueprint flow is unavailable, use **New → Web Service** with this repository, Docker, Singapore and the Free instance. Mirror the variables from [render.yaml](../render.yaml), including a new random JWT secret of at least 32 characters. Set the health check to `/live`. Use a single instance.

### Recover a failed startup

If a connection string appeared in a log, [reset the affected Neon role password](https://neon.com/docs/manage/roles#reset-a-password) and restart the branch's compute to close existing sessions. Copy fresh pooled and direct URLs from **Connect** on that branch. Replace both values in your local environment and restart any local server.

In Render, open the existing web service and select **Environment → Edit**. Update both URL fields, choose **Save only**, then **Manual Deploy → Deploy latest commit**. Check the commit on the deploy page. The startup log should say `Direct Postgres connection ready. Schema up to date.` Share only redacted logs.

## 3. Verify the public link

- Open the HTTPS `.onrender.com` URL in a private window. A sample order should reach delivery. Confirm that **Ask Relay** and the event stream respond.
- Check `/health` returns `status: ok`, `eval: true` and `demo: true`. Verify `/docs` renders and `/docs/json` lists the evaluation hook. Share only the public URL for verification.
- For signed tests use the project scripts from a local clone with the matching test webhook secret. Set `BASE_URL` to your own deployment and run `npm run test:deadlines`. Then run `npm run test:browser`. Set `ORDERS=300` and run `npm run simulate` to measure the hosted workload. These tests use real quotas.
- Before submitting, check the public API again after leaving it idle for at least 15 minutes. The challenge also requires a public GitHub repository at submission.

## How the free limits affect judging

[Render Free](https://render.com/docs/free) sleeps after 15 idle minutes. The first request can take about a minute to wake it. This can exceed a judge's timeout. While the process sleeps, no worker runs. Committed jobs remain in PostgreSQL and are checked on startup. No free-tier uptime guarantee is implied.

The Blueprint enables `PARK_IDLE_WORKERS=true` for this single process. When the queue is empty, workers wait for a committed READY transition. When jobs remain, the earliest deadline sets the next wake time. Tracking opens a dedicated database listener only while subscribers exist. Host liveness checks call `/live`, which avoids a database query. The separate `/health` endpoint checks database access.

Neon's [free allowance](https://neon.com/pricing) includes 100 CU-hours per project per month. Check compute, storage and data-transfer usage in the dashboard, especially after large simulations. A free quota can suspend service. Avoid artificial keep-alive traffic and leave both accounts on their free plans. This setup cannot guarantee availability through 31 January 2027.
