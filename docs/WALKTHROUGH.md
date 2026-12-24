# 20-minute walkthrough

Use a running server and a test database. Trace one order and follow each claim into code. Practice answering without reading this page aloud.

| Minutes | Show | Explain |
| --- | --- | --- |
| 0–2 | `/`, `/docs`, [app.ts](../src/app.ts) | Run a delivery at 4×, pause during transit, inspect the event stream, and switch to the OpenAPI request examples. Explain the sandbox flags. |
| 2–5 | [orders.ts](../src/orders.ts), [payments.ts](../src/payments.ts) | Explain why two retries share one order, why signing parsed JSON is wrong, and why payment confirmation alone leaves an order placed. |
| 5–10 | [SQL constraints](../db/001_dispatch.sql), [dispatch.ts](../src/dispatch.ts) | Draw one order and two numbered rider slots. Follow READY, claim, offer, reservation, expiry, acceptance and release. |
| 10–13 | [tracking.ts](../src/tracking.ts) | Walk from a five-second ping through the upsert, notification, fresh snapshot and SSE frame. Show how ETA changes after pickup. |
| 13–15 | [support.ts](../src/support.ts) | Ask both questions. Trace the intent model, customer access check and observable delay condition. Explain the difference between an estimate and a verified fact. |
| 15–18 | [integration tests](../test/relay.test.ts), [simulator](../scripts/simulate.ts) | Run the suite and the load test. Explain what is measured, why p95 rises above 200 concurrent orders and what the checks cannot prove. |
| 18–20 | [trade-offs](../ARCHITECTURE.md#5-trade-offs) | Discuss database outage recovery, shared rate limits, retention, multiple instances and replacing straight-line ETA with road routing. |

## Questions to practice

**Two workers select the same rider. How do you avoid overbooking?**

A worker takes a row lock on the rider, then rechecks slots in a new statement. The number of legal slots is fixed at provisioning. The unique rider/slot pair prevents two reservations in one slot. A reservation counts from offer creation, including the time before acceptance. Two workers assigning the same order also face a locked order and job, an order primary key in reservations and partial unique offer indexes.

**What happens at the exact 30-second boundary?**

An offer is actionable only if `expires_at > clock_timestamp()`. Equality is too late. The database evaluates the condition after the order lock is acquired. A late HTTP request gets 409 even between the deadline and the next worker tick. The worker retires the expired offer and searches for another rider.

**What if the server exits right after marking an order ready?**

READY and the job commit together. A failed commit leaves neither change visible. A committed job is eligible after restart. Transactions also couple offer creation, reservation and the next due time.

**How do location writes scale?**

Compute active riders divided by five for writes per second. The latest-position table has one row per rider. The GiST expression index supports bounding-box and proximity operations. Report actual query plans before claiming index performance. Notification fan-out depends on active orders, and a per-order channel shares each snapshot among local subscribers.

**Why use a local model?**

There are two narrow intents. A classifier is small, inspectable and works without a provider key. It selects the kind of explanation. Tool results determine the status, reason and ETA. It cannot answer open-ended questions about topics such as refunds. Unknown causes remain unknown.

**Which parts would change before accepting real money?**

Turn off evaluator provisioning and demo payment signing, rotate the shared test secret, enroll verified accounts, price from a catalog and implement refund reconciliation. Add a retention policy and production monitoring.

## Read-only SQL checks

Run on a test database after a simulation. Both queries should return zero rows.

```sql
SELECT order_id, count(*) AS winners
FROM offers
WHERE state = 'ACCEPTED'
GROUP BY order_id
HAVING count(*) > 1;

SELECT a.id, a.capacity, count(v.order_id) AS occupied
FROM actors a
JOIN reservations v ON v.rider_id = a.id
GROUP BY a.id, a.capacity
HAVING count(v.order_id) > a.capacity;
```

A final snapshot alone cannot detect a transient breach. Explain how the constraints and the simulator's in-flight assertions cover that gap.
