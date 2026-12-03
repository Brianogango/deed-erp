# Test ERP

A second copy of the ERP on the same Contabo server as the live one, for
trying the online store (and any change) without touching real data.

| | Live ERP | Test ERP |
|---|---|---|
| Address | `erp.deed.co.ke` | `test-erp.deed.co.ke` (site password) |
| Folder | `/var/www/deed-erp` | `/var/www/deed-erp-test` |
| PM2 app / port | `deed-erp`, 2 workers, 3000 | `deed-erp-test`, 1 worker, 3001 |
| Database | `deed_erp` | `deed_erp_test` (its name must contain "test") |
| Files | `/var/lib/deed-erp/blobs`, `.uploads` | `/var/lib/deed-erp-test/blobs`, `.uploads` |
| Deploy | `deed-erp-deploy.sh` (master) | `deed-erp-test-deploy.sh [branch]` |
| M-Pesa | live | Safaricom sandbox |
| Email / SMS / WhatsApp | on | off, except `TEST_MESSAGES_ALLOWED_TO` |

## What keeps it apart from the live ERP

- `DEED_ENV=test` in its `.env`. With it the ERP:
  - refuses to start unless every database address names a test database
    (an address already set in the server environment would otherwise win over `.env`);
  - sends no email, SMS or WhatsApp except to the numbers and addresses in
    `TEST_MESSAGES_ALLOWED_TO`;
  - shows a red "TEST ERP" ribbon on every page and tells search engines to stay away.
- The test deploy refuses to run against the live folder, a database that is not a
  test database, or the live `DATABASE_URL`, and refuses to build when the server has
  less than 4 GB free. It builds at low priority with a 3 GB heap.
- The live deploy only reaps stray processes from its own folder, so it never stops the test ERP.
- Only the product catalogue is copied from live (`scripts/test-erp/copy-catalogue.mjs`):
  no customers, contacts, invoices, orders, payments, repairs, users, settings or secrets.

## Setting it up (once)

Run as root on the server. Replace nothing in angle brackets in your head: each
command says what to type.

1. **DNS.** Add an A record `test-erp` → `167.86.66.225` for `deed.co.ke`
   (DNS only if the domain is on Cloudflare).

2. **Install the updated live deploy script first** (after this change is merged and
   deployed), so a live deploy can never stop the test ERP:

   ```bash
   install -m 755 /var/www/deed-erp/scripts/deploy/deed-erp-deploy.sh /usr/local/bin/deed-erp-deploy.sh
   ```

   ```bash
   install -m 755 /var/www/deed-erp/scripts/deploy/deed-erp-test-deploy.sh /usr/local/bin/deed-erp-test-deploy.sh
   ```

3. **Database and user.** The second command asks you to type a new password for the test user.

   ```bash
   sudo -u postgres createuser --pwprompt deed_erp_test
   ```

   ```bash
   sudo -u postgres createdb --owner=deed_erp_test deed_erp_test
   ```

4. **The folder.** A fresh clone of the same repository the live ERP uses:

   ```bash
   git clone "$(git -C /var/www/deed-erp remote get-url origin)" /var/www/deed-erp-test
   ```

   ```bash
   mkdir -p /var/lib/deed-erp-test/blobs /var/www/deed-erp-test/.uploads
   ```

5. **Settings file.** Copy the example and fill it in:

   ```bash
   cp /var/www/deed-erp-test/.env.test.example /var/www/deed-erp-test/.env && chmod 600 /var/www/deed-erp-test/.env
   ```

   ```bash
   nano /var/www/deed-erp-test/.env
   ```

   - Put the test user's password into both database addresses.
   - Fill each secret with a new value: run `openssl rand -hex 32` once per secret.
   - Put your own phone number and email in `TEST_MESSAGES_ALLOWED_TO` if you want
     to receive test messages; leave it empty to send nothing at all.
   - M-Pesa: the consumer key, secret and passkey of a **sandbox** app from
     developer.safaricom.co.ke.

6. **First build and start** (takes several minutes; uses `ecosystem.test.config.js`):

   ```bash
   deed-erp-test-deploy.sh master
   ```

   ```bash
   pm2 save
   ```

7. **First user.** Add `SETUP_ADMIN_SECRET=<a long random value>` to the test `.env`,
   restart, create the admin, then remove the line again and restart:

   ```bash
   pm2 restart deed-erp-test --update-env
   ```

   ```bash
   curl -sS -X POST http://localhost:3001/api/setup-admin -H 'Content-Type: application/json' -H "x-setup-secret: $(grep ^SETUP_ADMIN_SECRET= /var/www/deed-erp-test/.env | cut -d= -f2-)" -d '{"password":"Choose-A-Strong-1-Password!"}'
   ```

   It creates the Director `admin` with that password (16–128 characters with upper
   and lower case, a number and a symbol); you are asked to change it at first login.
   Then delete the `SETUP_ADMIN_SECRET` line from `.env` and run
   `pm2 restart deed-erp-test --update-env` again.

8. **Web address with a site password.**

   ```bash
   apt-get install -y apache2-utils && htpasswd -c /etc/nginx/deed-erp-test.htpasswd deed
   ```

   ```bash
   certbot certonly --nginx -d test-erp.deed.co.ke
   ```

   ```bash
   cp /var/www/deed-erp-test/ops/nginx-deed-erp-test.conf.example /etc/nginx/sites-available/deed-erp-test && ln -sf /etc/nginx/sites-available/deed-erp-test /etc/nginx/sites-enabled/deed-erp-test
   ```

   ```bash
   nginx -t && systemctl reload nginx
   ```

   The store and Safaricom reach `/api/public/`, `/api/mpesa/callback` and
   `/api/webhooks/` without the site password; they use their own keys.

9. **Copy the product catalogue from live.** Check the counts first, then copy:

   ```bash
   cd /var/www/deed-erp-test && SOURCE_DATABASE_URL="$(grep ^DATABASE_URL= /var/www/deed-erp/.env | cut -d= -f2- | tr -d \"\')" node scripts/test-erp/copy-catalogue.mjs --dry-run
   ```

   ```bash
   cd /var/www/deed-erp-test && SOURCE_DATABASE_URL="$(grep ^DATABASE_URL= /var/www/deed-erp/.env | cut -d= -f2- | tr -d \"\')" node scripts/test-erp/copy-catalogue.mjs
   ```

   ```bash
   pm2 restart deed-erp-test
   ```

   Run step 9 again whenever you want fresh products; it refreshes what is there.

10. **Connect the store's test site.** In the test ERP: Settings → Partner API, create a
    key with *Online store* ticked; Settings → Online store, set the menu and Deed Care+.
    On the store's test site set `ERP_BASE_URL=https://test-erp.deed.co.ke`, that key,
    the webhook secret, and the M-Pesa sandbox keys.

## Day to day

- Deploy a branch to try it: `deed-erp-test-deploy.sh my-branch` (or `master`).
- Log: `/var/log/deed-erp-test-deploy.log`; app log: `pm2 logs deed-erp-test`.
- If it says there is not enough free memory, try again at a quieter time; the live ERP comes first.
- Stop it when not needed: `pm2 stop deed-erp-test` (start: `pm2 start deed-erp-test`).
