# Tomato Live

Food delivery platform: orders, payments, rider dispatch and live tracking, with screens for customers,
restaurants, riders and operations.
Built with Node.js, Express, TypeScript, MySQL 8, Redis, BullMQ and React.

- [Architecture, data model and trade-offs](ARCHITECTURE.md) · [Feature status](#feature-status) · [Test logins](#test-logins) · [AI usage log](#ai-usage-log)
- [Run](#run) · [Develop and test](#develop-and-test) · [Simulator](#simulator) · [Deploy](deploy/README.md)
- [Auth](#auth-and-roles) · [Orders](#orders) · [Payments](#payments) · [Rider locations](#rider-locations) ·
  [Dispatch](#dispatch) · [Rate limits](#rate-limits) · [Web app](#web-app) · [Live tracking](#live-tracking) · [Support](#support-and-delay-reasons)
- [Known limits](#known-limits)

Live: https://tomato-live-dispatch.up.railway.app ([API docs](https://tomato-live-dispatch.up.railway.app/docs/))

## Architecture

```mermaid
flowchart LR
  C[Customer] & R[Restaurant] & D[Rider] --> API[Express API]
  API <--> DB[(MySQL)]
  API -->|locations, jobs, changes| RD[(Redis)]
  RD -->|jobs| W[Dispatch worker]
  W <--> DB
  W -->|nearest riders, changes| RD
  RD -->|changes| API
  API -->|live tracking| C
  API <-->|understand and word support questions| G[Groq]
```

One codebase runs as two processes: the API and a background worker.

- **MySQL** is the source of truth for orders, payments, offers and rider capacity.
- **Redis** holds rider positions, the job queue and change notifications. If it loses everything,
  riders reappear with their next ping and the worker finds waiting orders again from MySQL.
- **Groq** is optional. Without it, support answers come from keyword rules and the same data.

| Folder in `src/` | What it does |
| --- | --- |
| `auth`, `restaurants`, `eval` | Accounts and tokens, menus, evaluation actors |
| `orders` | Creation, state machine, cancellation |
| `payments` | Signed webhook and mock provider |
| `riders` | Location store and rider endpoints |
| `dispatch` | Offers, nearest-rider search, queue, worker, recovery |
| `tracking` | Change notifications, ETA and the live stream |
| `notifications` | Live updates for each account, and their history |
| `account` | Saved delivery addresses |
| `support`, `admin` | Support answers, delay reasons, dashboard numbers |
| `demo` | Demo accounts, menus and photos |

## Feature status

| Feature | Status |
| --- | --- |
| Accounts, roles, validation, one error format | Done |
| Orders with idempotency keys and a strict state machine | Done |
| Rider locations, offline after 60 seconds | Done |
| Queued dispatch: nearest rider, 30-second offers, capacity | Done |
| Live tracking over SSE with ETA | Done, with straight-line distance |
| Signed, idempotent payment webhook | Done, payments are simulated |
| AI support and delay reasons | Done, within Groq's free limits |
| Dispatch race tests and simulator | Done |
| Bonus: batching, surge-aware assignment, rate limiting | Done |
| Web apps for customer, restaurant, rider and operations | Done |
| Reassigning an accepted order when its rider goes offline | Not built |
| Real payments, road-based ETA | Not built |

## Run

Needs Docker.

1. Copy `.env.example` to `.env` and set the passwords, `JWT_SECRET` and `WEBHOOK_SECRET`.
   Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` for an admin account, and `ADMIN2_EMAIL` and `ADMIN2_PASSWORD` for a second one.
2. Run `docker compose up -d --build --wait`. Migrations run automatically.
3. Open http://localhost:3000 for the web app, http://localhost:3000/docs for the API and
   http://localhost:3000/health for status.

MySQL is on port 3307 and Redis on 6380, reachable from this machine only.

## Test logins

Set `DEMO_PASSWORD` in `.env` (12 to 72 characters) before starting. All demo accounts then use that password:

| Role | Sign-in page | Email |
| --- | --- | --- |
| Customer | `/login` | `customer@demo.test`, `customer2@demo.test`, `customer3@demo.test` |
| Restaurant | `/partner/login` | `restaurant1@demo.test` to `restaurant10@demo.test` |
| Rider | `/rider/login` | `rider1@demo.test` to `rider4@demo.test` |
| Admin | `/admin/login` | `ADMIN_EMAIL` and `ADMIN_PASSWORD` from `.env` |

**On the live site**, the customer, restaurant and rider accounts above use the password `ccd12b5438e344df`. They hold only demo data.
Admin logins are not published. Anyone can also register there as a customer, restaurant or rider, and
automated tests can get ready-made accounts with tokens from `POST /api/eval/actors`.

## Develop and test

Needs Node 24.

```
npm install
docker compose up -d --wait mysql redis
npm run migrate
npm run dev          # API with reload (stop the api container first)
npm run dev:worker   # worker with reload
npm --prefix web install && npm --prefix web run dev   # web app with reload, on port 5173
npm run typecheck
npm test             # uses the real MySQL and Redis, in the tomato_test database
```

GitHub runs the type check, all tests and the web build on every push (`.github/workflows/test.yml`).

## Web app

A React app in `web/`, served by the API. Each role has its own sign-in page and screens, and they work on phones too:

| Role | Page | What they can do |
| --- | --- | --- |
| Customer | `/` | Search and filter restaurants, basket, checkout, saved addresses, past orders, live map with ETA, support |
| Restaurant | `/partner` | Order board with cooking timers, menu and photos, open or closed, history, last 24 hours in numbers |
| Rider | `/rider` | Go online, offers with a countdown, stops on a map, capacity and vehicle, history |
| Admin | `/admin` | Live map, orders, restaurants, riders, dispatch, delays, hourly charts, system health |

Customers, restaurants and riders can register. Admins can only sign in. Signing in on another role's page
is refused with a link to the right one.

**Live updates:** `GET /api/notifications/stream` tells each account that one of its orders changed. The screen then
loads the current data, so a missed message cannot leave it wrong. Lists are also loaded again every few seconds.

**Demo data:** set `DEMO_PASSWORD` in `.env` before starting. That creates `restaurant1@demo.test` to `restaurant10@demo.test`,
`rider1@demo.test` to `rider4@demo.test`, and `customer@demo.test`, `customer2@demo.test` and `customer3@demo.test`.
One browser can be signed in to all four roles at once. A rider's **practice ride** goes to the next stop by itself.

**Who works with whom** (`src/dispatch/pools.ts`): accounts are evaluation, demo or registered.

- Registered accounts work with everyone, so a registered rider can deliver an evaluation order and the other way round.
- Demo riders never get orders that involve an evaluation actor, so they cannot disturb automated tests.
- The operations screens leave test traffic out unless **Test traffic** is on.

The food photos are from Unsplash, with credits in `web/public/food/CREDITS.md`.

Tracking uses `fetch` to read the event stream, because the browser's `EventSource` cannot send
the login token in a header.

## Simulator

Uses only the public API: customers order and pay, restaurants cook, and riders move, answer
offers and deliver. The server needs `EVAL_MODE=true`.

```
npm run simulate                                  # 200 orders, 100 riders
npm run simulate -- --orders 300 --spread 40      # 300 orders within 40 seconds
npm run simulate -- --url https://example.com     # a deployed server
```

It exits with an error if an order is assigned twice, a rider goes over capacity, or an order is
not delivered. Results on 27 December 2026 for `--orders 300 --riders 100 --spread 120`, with batching and surge on:

| Measure | Laptop | Live on Railway |
| --- | --- | --- |
| Delivered | 300 of 300 in 161 s | 300 of 300 in 158 s |
| Double assignments, over capacity, server errors | 0, 0, 0 | 0, 0, 0 |
| Ready until the rider sees the offer (median, p95, max) | 552, 992, 1084 ms | 665, 1300, 1603 ms |
| Ready until a rider accepts (median, p95, max) | 635, 1346, 2326 ms | 951, 1842, 3161 ms |
| Offers declined and moved to another rider | 39 | 32 |
| Tracking messages out of order | 0 of 219 | 0 of 229 |

Riders check for offers once a second, which is part of these times.

300 orders were also run on the laptop while the worker was killed and Redis and MySQL were restarted. All of them
were still delivered once each, with correct rider counters. Requests made while MySQL is down
fail with a 503 and work when repeated.

100 riders with capacity 2 can hold 200 orders at once, so 300 orders only finish because
deliveries free up slots.

## Auth and roles

`POST /api/auth/register` creates a customer, restaurant or rider and returns a JWT.
`POST /api/auth/login` returns one for an existing account. Send it as `Authorization: Bearer <token>`.
Admins cannot register; the migrate step creates up to two from the environment.
Login may also send `role`. An account with another role then gets a 403 `WRONG_ROLE`.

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
- `note` is optional, for the restaurant and rider. A closed restaurant refuses orders with a 409 `RESTAURANT_CLOSED`.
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
| New event for an order that is already paid | 200, recorded, but the order does not change and nobody is notified again |
| Order already cancelled | 200, payment is recorded and refunded |

**Replays:** a replayed event is acknowledged with 200 but has no effect. Providers send an event again until they get
a 2xx, so an error would only cause more replays. The event id is a primary key, saved in the same transaction as the
payment, so copies that arrive at the same moment are also processed once. A replay older than 5 minutes gets a 401, and
the time cannot be changed because it is part of the signature.

`POST /api/payments/orders/:id/pay` lets a customer pay their own order through the mock
provider, which signs an event and sends it to the webhook over HTTP.

## Rider locations

Riders send `POST /api/riders/:id/location` with `{"lat": 12.97, "lng": 77.59}` every 5 seconds.

- Each ping is one atomic Redis write to two keys: the latest position, for `GEOSEARCH`, and `riders:seen`
  (a sorted set of last ping times). Positions are in `riders:geo` for evaluation riders and `riders:geo:live` for demo riders. Registered riders are in both.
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

### Batching

Two orders share a trip when they come from the same restaurant and their addresses are within 2 km.
When an order gets an offer, a waiting order that fits is dispatched straight after it. It goes to
**its own nearest free rider**, which is normally the same one. If that rider is full, or somebody
else is nearer, it goes to them instead and the orders are not batched. Both offers then carry the same
`batch_id`, and the rider still answers each one.

The rider's stops are planned nearest first, with food always collected before it is delivered
(`GET /api/riders/{id}/route`). Each customer's ETA follows that route, so it includes earlier drops.

### Surge

A surge is when at least 3 orders wait within 3 km and there are more of them than free rider slots.
During one, the longest-waiting orders are handled first and the search may reach 15 km. Surge only changes
which order goes first and how far to look. Every order is still offered to its nearest free rider.

## Rate limits

Counted per minute in Redis. Over the limit gives 429 `RATE_LIMITED` with a `Retry-After` header.

| Who | Requests a minute |
| --- | --- |
| Customer, rider | 240, 600 |
| Restaurant, admin | 1200 |
| Evaluation actor | 30,000 |
| Support questions, per account | 10, or 30 for evaluation actors |
| Login, per account and address | 30 |
| Creating accounts, per address | 30, or 30,000 in evaluation mode |

If Redis is down, requests are allowed. The payment webhook is not limited, because it is signed.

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

- With a rider (`eta_basis: "route"`): rider to restaurant to customer, or rider to customer after pickup.
- Before there is a rider (`"plan"`): the promised time, but never less than 9 minutes for finding a rider and
  pickup, plus the ride.
- `eta_seconds` is null, with `eta_unavailable_reason`, when the order is finished or the rider is offline.

## Support and delay reasons

`POST /api/support/ask` with `{"question": "Why is it late?"}`, and optionally `order_id` and `conversation_id`.
It understands English, Hindi and Hinglish.

1. **Which order:** the given one, else the one being talked about, else the only open one, else the latest. With
   several open orders, the reply asks which one and lists them in `options`.
2. **Which data:** Groq picks up to three read-only tools: `getOrderStatus`, `getRiderTracking`, `getDelayReason`,
   `getPaymentStatus` and `getCancellationOptions`.
3. **Facts:** the server checks whose order it is, runs the tools and writes the facts as plain sentences.
4. **Wording:** a second Groq request turns only those facts into a natural reply.
5. **Check** (`src/support/check.ts`): every number must be in the facts, and no sentence may contradict the real
   status, payment, lateness or cancellation. Promises and links are refused. If anything is wrong, the customer gets
   the server's sentences from step 3 instead.

| Field in the reply | Meaning |
| --- | --- |
| `answer`, `status`, `facts`, `tool_calls` | The reply, the true status, the data used and the tools that ran |
| `source` | `ai`, or `fallback` when keyword rules picked the tools |
| `written_by` | `ai`, or `server` when the server's own sentences are shown |
| `conversation_id` | Send it back to ask a follow-up, such as "and the money?" |

- **Follow-ups:** Redis keeps the last 4 questions and answers for 30 minutes, under the account's id. They are
  shortened to 200 characters each, so a long conversation costs no more than a short one.
- **Privacy:** Groq gets the question, restaurant names and the facts. It gets no ids, people's names, phone numbers or addresses.
- **Without Groq:** each of the two models has its own free quota. If one is used up the other takes over, and after
  that keyword rules pick the tools.
- The assistant only reads. It explains how to cancel, but cannot do it.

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

## Known limits

- The ETA uses straight-line distance and an average speed, not roads or traffic.
- Payments and refunds are simulated. No provider is contacted.
- If an assigned rider goes offline, the order stays with them and tracking shows it. An admin or the
  restaurant can cancel before pickup, but there is no automatic reassignment.
- One Redis and one MySQL serve everything. That is enough for one city, but neither has a standby.
- Login tokens last 24 hours and cannot be revoked early.
- Batches hold two orders at most.
- The map uses OpenStreetMap's public tiles, which are for light use only.
- Groq's free limits are low: about 100 requests a day for each of two models, and an answer needs two. After that, support uses
  keyword rules and fixed sentences in English.
- The check on AI wording uses patterns for English, Hindi and Hinglish. It covers numbers, status, payment, lateness and
  cancellation, but it cannot understand every possible sentence.

## AI usage log

**While building:** the code, tests and documentation were written with Claude Code, an AI coding assistant, directed by the
project owner. The owner set the requirements and constraints, approved the plan and each stage, and chose the hosting and scope.
Commits written with it carry a `Co-Authored-By` line.

| Stage (26 and 27 December 2026) | What AI was used for |
| --- | --- |
| Planning | Reviewing the brief and proposing the plan and data model |
| Backend | Orders, payments, dispatch, tracking, support, tests and simulator |
| Web apps | Design and code of the four apps |
| Audit | Checks against the brief, load and crash tests, then fixes for what they found |
| Documentation and deployment | README, ARCHITECTURE and the Railway setup |

**In the product:** Groq runs `openai/gpt-oss-20b` to choose support tools and `openai/gpt-oss-120b` to word the answers. The
server supplies the facts and checks the wording. See [Support](#support-and-delay-reasons).
