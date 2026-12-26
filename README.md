# Tomato Live

Food delivery backend: orders, payments, rider dispatch and live tracking.

One codebase runs as two processes, an Express API and a background worker.
MySQL holds all transactional data. Redis holds rider locations, queues and live notifications.

## Run

Needs Docker.

1. Copy `.env.example` to `.env` and set both passwords.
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

## Conventions

- Money is integer paise. Times are UTC. Ids are UUID strings.
- Every error is `{"error": {"code", "message", "details"?, "request_id"}}`.
- To change the schema, add a new numbered file to `migrations/`. Never edit an applied one.
