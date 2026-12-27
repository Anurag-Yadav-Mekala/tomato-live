# Architecture

One TypeScript codebase runs as two processes, an API and a dispatch worker, on top of MySQL and Redis.
The [README](README.md) covers setup, endpoints and behaviour in detail.

## Diagram

```mermaid
flowchart LR
  C[Customer app] & R[Restaurant app] & D[Rider app] & A[Operations app] -->|HTTPS, JSON| API[Express API]
  P[Mock payment provider] -->|signed webhook| API
  API <-->|transactions| DB[(MySQL)]
  API -->|rider positions, dispatch jobs, changes| RD[(Redis)]
  RD -->|BullMQ jobs| W[Dispatch worker]
  W <-->|offers| DB
  W -->|nearest riders, changes| RD
  RD -->|Pub/Sub| API
  API -->|Server-Sent Events| C
  API <-->|choose tools, word facts| G[Groq]
```

### Order states

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED: restaurant, after payment
  ACCEPTED --> READY: restaurant
  READY --> PICKED_UP: assigned rider
  PICKED_UP --> DELIVERED: assigned rider
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  READY --> CANCELLED: restaurant or admin
```

### From ready to assigned

1. The restaurant marks the order READY. The API commits that to MySQL, then adds a job to the queue.
2. The worker asks Redis for online riders within 3, 5, then 10 km and offers the order to the nearest one with a free slot.
3. The rider has 30 seconds. After a decline or no answer, the next nearest rider gets the offer.
4. Accepting is one MySQL transaction that locks the order, then the rider, then the offer, and checks everything again.
5. If a job is lost, the worker finds the waiting order again in MySQL.

## Data model

```mermaid
erDiagram
  users ||--o| customers : is
  users ||--o| restaurants : is
  users ||--o| riders : is
  restaurants ||--o{ menu_items : sells
  customers ||--o{ customer_addresses : saves
  customers ||--o{ orders : places
  restaurants ||--o{ orders : prepares
  riders |o--o{ orders : delivers
  orders ||--|{ order_items : contains
  menu_items ||--o{ order_items : "ordered as"
  orders ||--o{ order_status_history : records
  customers ||--o{ idempotency_records : sends
  orders ||--o| payments : "paid by"
  orders ||--o{ payment_events : receives
  orders ||--o{ rider_offers : "offered in"
  riders ||--o{ rider_offers : gets
```

The database itself enforces the most important rules:

| Rule | How |
| --- | --- |
| One order per idempotency key | Primary key on customer and key in `idempotency_records` |
| A payment event is processed once | The event id is the primary key of `payment_events` |
| One payment per order | The order id is the primary key of `payments` |
| A rider never holds more than their capacity | Check that `active_orders + reserved_slots <= capacity` in `riders` |
| At most one pending or accepted offer per order | Unique key on `rider_offers.live_order_id` |

Redis holds only data that can be rebuilt or lost: rider positions, last ping times, queue jobs, rate limit counters and
recent support messages.

## Trade-offs

| Decision | Why | Cost |
| --- | --- | --- |
| MySQL decides assignments, not Redis | Row locks and constraints make a double assignment impossible to save | Every accept needs a transaction |
| Rider positions only in Redis | Pings arrive every few seconds per rider and never load MySQL | After a Redis loss, riders reappear with their next ping |
| A separate worker with a queue | Dispatch never slows down a request and continues after a crash | One more process to run |
| Offer to one rider at a time | The nearest rider always gets the first chance | Each rider who does not answer costs up to 30 seconds |
| Server-Sent Events, not WebSockets | Updates only go to the customer, over plain HTTP | Riders send their position with normal requests |
| Pub/Sub says only that something changed | The API loads the current state, so an old message cannot replace a newer one | An extra read for each change |
| A replayed webhook answers 200 with `duplicate: true` | Payment providers repeat an event until they get a 2xx | A replay is acknowledged, not refused |
| The server supplies and checks the AI's facts | The AI cannot change an order, and wrong claims are replaced | Pattern checks cannot understand every sentence |
| ETA from straight-line distance and average speed | Free, fast and needs no map service | Less accurate than real roads |
| An accepted order stays with its rider | An order can never have two riders | If the rider goes offline, someone has to cancel before pickup |
| One MySQL and one Redis | Simple, and enough for the tested load | No standby if one fails |
