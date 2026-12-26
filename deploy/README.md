# Deploying to a server

These steps are for Ubuntu on an Oracle Always Free VM (Ampere A1, 2 OCPUs and 12 GB is plenty).
Any Linux server with Docker works the same way.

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
