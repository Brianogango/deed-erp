# Test environment (erp-test) for e-commerce testing

A second, fully separate copy of the ERP on the same Contabo server, for
testing the online shop against. It has its own database, its own files and
its own subdomain, and it can never touch the live ERP's data.

```
LIVE  shop.deed.co.ke      ──key A──▶ erp.deed.co.ke      (PM2 deed-erp,      DB deed_erp,      user deed_app)
TEST  shop-test.deed.co.ke ──key B──▶ erp-test.deed.co.ke (PM2 deed-erp-test, DB deed_erp_test, user deed_test)
```

## What protects the live data

| Guard | Where |
|---|---|
| The test app refuses to start unless **every** database address it reads (`DATABASE_URL`, `POSTGRES_URL`, `deed_erp_POSTGRES_URL`, `REPORTING_DATABASE_URL`) is a database whose name ends in `_test`. A live build refuses to start on a `_test` database. | `lib/env/app-env.ts`, `instrumentation.ts` |
| The test app refuses to start unless its file folders (`BLOB_STORE_DIR`, and `UPLOADS_DIR` / `OBJECT_STORE_DIR` if set) have `test` in their path. The blob store otherwise defaults to the live folder. | same |
| The `deed_test` database user has no permission to connect to `deed_erp`. | step 1 below |
| The test app sends **no** real email (all mail goes to `TEST_EMAIL_REDIRECT`, or is only logged), **no** SMS, **no** WhatsApp; M-Pesa is always the Safaricom **sandbox**, even if `MPESA_ENV=production` is set by mistake. | `lib/integrations/email.ts`, `telerivet.ts`, `whatsapp.ts`, `lib/mpesa/config.ts` |
| Every page shows an orange **TEST ENVIRONMENT** badge. | `app/layout.tsx` |
| The test-environment scripts only write to a `_test` database, and the catalogue copy reads live inside a **read-only** transaction, as a read-only user. | `scripts/test-env/` |
| Partner API keys are stored per database: the shop's live key does not work on erp-test and the test key does not work on live. | built in |

**Customer data is never copied.** The test database holds the live
*catalogue* (products, categories, brands, prices, photo links) and made-up
customers and stock only.

---

## 1. Database and users (once)

On the server, as the postgres superuser (`sudo -u postgres psql`):

```sql
-- the test database and its own user
CREATE ROLE deed_test LOGIN PASSWORD '<a new strong password>';
CREATE DATABASE deed_erp_test OWNER deed_test;

-- the test user may not even connect to the live database
REVOKE CONNECT ON DATABASE deed_erp FROM PUBLIC;
GRANT CONNECT ON DATABASE deed_erp TO deed_app;   -- the live app's user (use its real name)

-- a read-only user for copying the catalogue from live
CREATE ROLE deed_readonly LOGIN PASSWORD '<another strong password>';
GRANT CONNECT ON DATABASE deed_erp TO deed_readonly;
\c deed_erp
GRANT USAGE ON SCHEMA public TO deed_readonly;
GRANT SELECT ON tax_rates, categories, brands, products, product_images, price_lists, price_list_items TO deed_readonly;
```

**Before running the REVOKE line**, list every database user that connects to
the live database (the app, backups, reporting: `\du` and the live `.env` /
backup scripts) and add a `GRANT CONNECT … TO <user>` for each, or they will
lose access.

Check: `psql -h localhost -U deed_test deed_erp` must fail with
*permission denied for database "deed_erp"*, and the live ERP and the nightly
backup must still work.

## 2. Code (once)

```bash
sudo mkdir -p /var/www/deed-erp-test /var/lib/deed-erp-test/blobs /var/lib/deed-erp-test/uploads
cd /var/www/deed-erp-test
git clone <the repo URL> .
pnpm install --frozen-lockfile
```

## 3. `.env` for the test copy

Create `/var/www/deed-erp-test/.env`. Start from **nothing**, not from a copy
of the live `.env`.

```
APP_ENV=test
NEXT_PUBLIC_APP_ENV=test
PORT=3100

DATABASE_URL=postgresql://deed_test:<password>@localhost:5432/deed_erp_test
# Do not set POSTGRES_URL / deed_erp_POSTGRES_URL / REPORTING_DATABASE_URL,
# or set them to the same _test database.

NEXT_PUBLIC_APP_URL=https://erp-test.deed.co.ke
NEXTAUTH_URL=https://erp-test.deed.co.ke

# New secrets: never reuse the live ones (openssl rand -base64 48)
AUTH_SECRET=<new>
NEXTAUTH_SECRET=<same as AUTH_SECRET>
CUSTOMER_PORTAL_SECRET=<new>
INTERNAL_API_SECRET=<new>
MFA_ENCRYPTION_KEY=<new>
MFA_CHALLENGE_SECRET=<new>
CRON_SECRET=<new>
SETUP_ADMIN_SECRET=<new, removed again after step 7>

# Files: its own folders (must contain "test")
BLOB_STORE_DIR=/var/lib/deed-erp-test/blobs
UPLOADS_DIR=/var/lib/deed-erp-test/uploads

# M-Pesa: Safaricom Daraja SANDBOX app (developer.safaricom.co.ke)
MPESA_ENV=sandbox
MPESA_CONSUMER_KEY=<sandbox key>
MPESA_CONSUMER_SECRET=<sandbox secret>
MPESA_SHORTCODE=174379
MPESA_PASSKEY=<sandbox passkey from the Daraja portal>
MPESA_CALLBACK_URL=https://erp-test.deed.co.ke/api/mpesa/callback

# Email: optional single inbox that receives every test email
TEST_EMAIL_REDIRECT=<a team inbox you own>
# Leave WhatsApp / Telerivet / SMS settings out entirely.
```

**M-Pesa sandbox:** sign up at developer.safaricom.co.ke, create an app with
*Lipa Na M-Pesa Sandbox*, and use the test shortcode, passkey and test phone
numbers it gives you. No real money moves.

## 4. Build the database and fill it

```bash
cd /var/www/deed-erp-test
pnpm test-env:reset                       # builds an empty deed_erp_test (asks you to type its name)
SOURCE_DATABASE_URL=postgresql://deed_readonly:<password>@localhost:5432/deed_erp \
  pnpm test-env:copy-catalogue            # products, categories, brands, prices, photo links
pnpm test-env:seed                        # 10 made-up customers; 5 units / 2 TEST- serials per product
```

Photo files: copy only the folder holding product photos (look at a
`product_images.image_url` to see which folder that is), nothing else:

```bash
sudo rsync -a <live UPLOADS_DIR>/<product photo folder>/ /var/lib/deed-erp-test/uploads/<product photo folder>/
```

## 5. Build and run

```bash
pnpm build
pm2 start pnpm --name deed-erp-test -- start
pm2 save
pm2 logs deed-erp-test --lines 20   # expect: "TEST ENVIRONMENT — no real email, SMS or WhatsApp…"
```

If you see `REFUSING TO START`, the message says which setting points at the
wrong database or folder.

## 6. Nginx and HTTPS

Copy the live site block to `/etc/nginx/sites-available/erp-test`, change
`server_name` to `erp-test.deed.co.ke` and `proxy_pass` to
`http://127.0.0.1:3100`, enable it, then add the DNS record and the certificate:

```bash
sudo ln -s /etc/nginx/sites-available/erp-test /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d erp-test.deed.co.ke
```

## 7. First sign-in

```bash
curl -X POST https://erp-test.deed.co.ke/api/setup-admin \
  -H "x-setup-secret: <SETUP_ADMIN_SECRET>" -H "Content-Type: application/json" \
  -d '{"password":"<16+ chars, upper, lower, number, symbol>"}'
```

Sign in as `admin`, create the test team's users, then **remove
`SETUP_ADMIN_SECRET`** from `.env` and `pm2 restart deed-erp-test`.

## 8. Connect the test shop

In erp-test: **Settings › Partner API keys › New key** ("shop-test"). Put that
key and `https://erp-test.deed.co.ke` in the **test shop's** settings. The live
shop keeps the live key and `https://erp.deed.co.ke`.

## Starting over

```bash
cd /var/www/deed-erp-test
pnpm test-env:reset && SOURCE_DATABASE_URL=… pnpm test-env:copy-catalogue && pnpm test-env:seed
```

Users and API keys are wiped too: repeat steps 7–8.

## Updating the test copy

```bash
cd /var/www/deed-erp-test && git pull && pnpm install --frozen-lockfile && pnpm build && pm2 restart deed-erp-test
```

Schema changes reach the test database with `npx prisma db push` (or a reset).
