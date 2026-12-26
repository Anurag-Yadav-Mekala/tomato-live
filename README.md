# Tomato Live

Food delivery backend: orders, payments, rider dispatch and live tracking.

One codebase runs as two processes, an Express API and a background worker.
MySQL holds all transactional data. Redis holds rider locations, queues and live notifications.

## Run

Needs Docker.

1. Copy `.env.example` to `.env` and set the passwords, `JWT_SECRET` and `WEBHOOK_SECRET`.
   Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` too if you want an admin account.
2. Run `docker compose up -d --build --wait`. Migrations run automatically.
3. Open http://localhost:3000/docs for the API and http://localhost:3000/health for status.

MySQL is on port 3307 and Redis on 6380, reachable from this machine only.

## Develop and test

Needs Node 24.

```
npm install
docker compose up -d --wait mysql redis
npm run migrate
npm run dev          # API with reload (stop the api container first)
npm run dev:worker   # worker with reload
npm run typecheck
npm test             # uses the real MySQL and Redis, in the tomato_test database
```

## Auth and roles

`POST /api/auth/register` creates a customer, restaurant or rider and returns a JWT.
`POST /api/auth/login` returns one for an existing account. Send it as `Authorization: Bearer <token>`.
Admins cannot register; the migrate step creates one from the environment.

With `EVAL_MODE=true`, `POST /api/eval/actors` creates test actors and returns their tokens.
These accounts have no email or password, so they cannot log in, and they can never be admins.
Their tokens stop working when `EVAL_MODE` is off.

## Orders

`POST /api/orders` needs a customer token and an `Idempotency-Key` header:

```json
{
  "restaurant_id": "<uuid>",
  "items": [{ "menu_item_id": "<uuid>", "quantity": 2 }],
  "delivery": { "address": "12 Lake Road", "location": { "lat": 12.97, "lng": 77.59 } }
}
```

- Item ids come from `GET /api/restaurants/:id/menu`. The server calculates `total`.
- `delivery` is optional when the customer has a saved address. Evaluation customers always have one.
- Evaluation customers may also leave out `items` to order one of the first menu item.
- The same key and body returns the original order with `Idempotent-Replayed: true`. The same key with a different body is a 409.

`POST /api/orders/:id/status` takes `{"status": "...", "reason": "optional"}`:

| From | To | Who |
| --- | --- | --- |
| PLACED | ACCEPTED | restaurant, once paid |
| ACCEPTED | READY | restaurant |
| READY | PICKED_UP | assigned rider |
| PICKED_UP | DELIVERED | assigned rider |
| PLACED, ACCEPTED | CANCELLED | customer, restaurant |
| READY | CANCELLED | restaurant |

An admin may do any of these. Anything else is a 409 `ILLEGAL_TRANSITION`.
Every change locks the order row first, then the rider, then the offer. Cancelling refunds a paid
order, withdraws a pending offer and frees the rider's slot in the same transaction.

## Payments

All payments are simulated. The provider sends `POST /api/payments/webhook` with
`X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>`:

```json
{ "id": "evt_1", "type": "payment.succeeded", "data": { "order_id": "<uuid>", "amount": 36000 } }
```

`amount` must equal the order's `total`, in paise.

| Event | Response |
| --- | --- |
| Missing or wrong signature, or a timestamp more than 5 minutes off | 401 |
| Unknown order | 404 |
| Wrong amount | 422, and the event id stays unused |
| Valid | 200, order is `PAID` |
| Event id seen before | 200 with `"duplicate": true`, nothing changes |
| Order already cancelled | 200, payment is recorded and refunded |

`POST /api/payments/orders/:id/pay` lets a customer pay their own order through the mock
provider, which signs an event and sends it to the webhook over HTTP.

## Rider locations

Riders send `POST /api/riders/:id/location` with `{"lat": 12.97, "lng": 77.59}` every 5 seconds.

- Each ping is one atomic Redis write to two keys: `riders:geo` (latest position, for `GEOSEARCH`)
  and `riders:seen` (a sorted set of last ping times).
- Pings never touch MySQL, and each rider keeps one entry in each key. Memory depends on the number
  of riders, not the number of pings.
- A rider whose last ping is 60 seconds old is offline and left out of nearest-rider searches.
- The last known position stays for 10 minutes so tracking can show it as stale. Then the worker removes it.
- To scale past one Redis, split both keys by city, since a dispatch search never crosses cities.

## Dispatch

When an order becomes READY the API commits, then adds a job. The worker does the rest:

1. Find online riders around the restaurant within 3 km, then 5 km, then 10 km, nearest first.
2. Offer the order to the nearest one with a free slot. Riders who already declined or missed it
   are used only when nobody else is left, and not within 30 seconds.
3. The rider has 30 seconds to `accept` or `reject`. Otherwise the order moves to the next rider.
4. If nobody is free, try again every 2 seconds, or every 30 seconds after 60 failed searches.
   When a rider frees a slot, the longest-waiting orders around them are tried at once.

**No order goes to two riders and no rider goes over capacity**, because:

- `active_orders + reserved_slots` never passes `capacity`. An offer reserves a slot, so a rider
  can always take what they were offered.
- Each change locks the order row, then the rider row, then the offer row, and checks again after locking.
- Two database rules back this up: a unique index allows one open or accepted offer per order,
  and a check constraint limits the rider's load.

**Late accepts** compare the offer's expiry time with the database clock while holding the locks.
They get a 409 `OFFER_EXPIRED` even if the expiry job has not run yet.

**Lost work** is found again from MySQL. Once a second, a recovery loop looks for expired offers and
waiting orders that are due. Jobs only say "look at this now", so running one twice does nothing.
There is at most one running and one waiting job per order.

## Live tracking

`GET /api/orders/:id/track` is a Server-Sent Events stream for the order's customer, restaurant,
assigned rider and admins:

```
curl -N -H "Authorization: Bearer <token>" http://localhost:3000/api/orders/<id>/track

data: {"type":"location","order_id":"...","status":"PICKED_UP","rider_location":{"lat":12.97,"lng":77.59},
       "rider_online":true,"eta_seconds":412,"eta_at":"...","version":8, ...}
```

- Every message is the complete current state. `type` is `snapshot` first, then `status` or `location`.
- After a dropped connection, just reconnect. The first message is always the current state.
- `version` never goes down within a stream. The stream ends after DELIVERED or CANCELLED.
- Evaluation actors may pass `?token=` instead of the header, for browser `EventSource`. Real users cannot.

**How it works:** after a change is saved, Redis Pub/Sub says only "this order changed" or "this rider
moved". Each API process has one subscriber connection and loads the current state itself, so an old
message can never overwrite a newer state. A location ping needs no MySQL query. Every 15 seconds a
heartbeat re-reads the order, which covers lost messages and notices riders going offline.

**ETA** is an estimate: straight-line distance x 1.3, at 25 km/h.

- Before pickup: rider to restaurant, plus restaurant to customer. After pickup: rider to customer.
- `eta_seconds` is null, with `eta_unavailable_reason`, while the food is not ready, no rider is
  assigned, or the rider is offline.

## Support and delay reasons

`POST /api/support/ask` with `{"question": "Why is it late?", "order_id": "optional"}`:

1. The server picks the order (the given one, or the customer's latest open one) and checks access.
2. Groq picks one tool: `getOrderStatus`, `getRiderTracking` or `getDelayReason`.
3. The server runs the tool on real data and writes the answer from the result.

The model never writes the answer, and its text and arguments are ignored, so it cannot invent a
status. Each reply includes the true `status`, the `facts` used and the `tool_calls` made. Groq sees
only the question and the order id. If Groq is missing, slow or rate limited, keyword rules pick the
tool and `source` is `fallback`.

**Delay reasons** compare each stage with the time the promise allowed for it, and blame the stage
that went over by the most:

| Stage | Allowed | Reason |
| --- | --- | --- |
| Payment | 1 min | `PAYMENT_PENDING` |
| Restaurant | its preparation time | `RESTAURANT_DELAY` |
| Finding a rider | 2 min | `NO_RIDER_AVAILABLE` or `OFFERS_NOT_ACCEPTED` |
| Pickup | 7 min | `PICKUP_DELAY` or `RIDER_OFFLINE` |
| Ride to the customer | travel estimate | `DELIVERY_DELAY` or `RIDER_OFFLINE` |

Admins see every late order of the last 24 hours at `GET /api/admin/delays`.

## Conventions

- Money is integer paise. Times are UTC. Ids are UUID strings.
- Every error is `{"error": {"code", "message", "details"?, "request_id"}}`.
- To change the schema, add a new numbered file to `migrations/`. Never edit an applied one.
