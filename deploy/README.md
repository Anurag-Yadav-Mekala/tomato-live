# Deploying

The live site runs on [Railway](#railway). [Any Linux server with Docker](#a-linux-server) also works.

## Railway

One project with four services, all in the same region. Only `api` has a public address.

| Service | Source | Start command | Storage |
| --- | --- | --- | --- |
| `mysql` | image `mysql:8.4` | `docker-entrypoint.sh mysqld --disable-log-bin --innodb-redo-log-capacity=64M --default-time-zone=+00:00 --character-set-server=utf8mb4` | `/var/lib/mysql` |
| `redis` | image `redis:8-alpine` | `/bin/sh -c "chown -R redis:redis /data && exec docker-entrypoint.sh redis-server --appendonly yes --maxmemory-policy noeviction --requirepass $REDIS_PASSWORD"` | `/data` |
| `api` | this repository | from the Dockerfile; pre-deploy `node dist/migrate.js`; health check `/health` | |
| `worker` | this repository | `node dist/worker.js` | |

Variables:

- `mysql`: `MYSQL_DATABASE=tomato`, `MYSQL_USER=tomato`, `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`
- `redis`: `REDIS_PASSWORD`
- `api` and `worker`: `PORT=3000`, `JWT_SECRET`, `GROQ_API_KEY`, `EVAL_MODE=true`,
  `WEBHOOK_SECRET=whsec_aiopen_r2_test`, `DB_HOST=mysql.railway.internal`, `DB_PORT=3306`,
  `DB_PASSWORD=${{mysql.MYSQL_PASSWORD}}` and
  `REDIS_URL=redis://default:${{redis.REDIS_PASSWORD}}@redis.railway.internal:6379/0`
- `api` only: `CLIENT_IP_HEADER=x-real-ip`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN2_EMAIL`, `ADMIN2_PASSWORD`, `DEMO_PASSWORD`

Deploy an update with `railway up --service api`, then `railway up --service worker`.

## A Linux server

These steps are for Ubuntu with at least 4 GB of memory.

1. **Open the ports.** In the VM's subnet security list, allow inbound TCP 80 and 443 from `0.0.0.0/0`.
   Leave everything else closed. MySQL and Redis are only reachable from the server itself.

2. **Install Docker**, then log out and in again:

   ```
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER
   ```

3. **Get the code and settings:**

   ```
   git clone https://github.com/Anurag-Yadav-Mekala/tomato-live.git
   cd tomato-live
   cp .env.example .env
   nano .env
   ```

   Fill in every value. For the evaluation, set `EVAL_MODE=true` and
   `WEBHOOK_SECRET=whsec_aiopen_r2_test`. Set `SITE_ADDRESS` to a name that points to the server.
   Without a domain, use the free `sslip.io` service: for the IP 203.0.113.7 the name is
   `203-0-113-7.sslip.io`.

4. **Start it.** Migrations run automatically, and Caddy gets the HTTPS certificate:

   ```
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait
   ```

5. **Check it** from another computer:

   ```
   curl https://<SITE_ADDRESS>/health
   npm run simulate -- --url https://<SITE_ADDRESS> --orders 300 --spread 40
   ```

To update, run `git pull` and step 4 again. To see logs, run `docker compose logs -f api worker`.

If the site cannot be reached although the containers are healthy, the VM's own firewall may be
blocking it. Oracle's Ubuntu images ship with one:

```
sudo iptables -I INPUT 6 -p tcp -m multiport --dports 80,443 -j ACCEPT
sudo netfilter-persistent save
```
