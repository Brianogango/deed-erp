# Your local store with the test ERP

How to point the online store (`deed-commerce`), running on your own computer,
at the test ERP on the server (`test-erp.deed.co.ke`, see `TEST_ERP.md`).

The store does **not** need hosting for this. It calls the ERP from your
computer, and M-Pesa calls the test ERP (which is public), not your computer.

## Before you start

- The test ERP is set up and you can sign in at `https://test-erp.deed.co.ke`
  (`TEST_ERP.md`, steps 1–9).
- The product catalogue has been copied into it (`TEST_ERP.md`, step 9).
- The store runs locally on its sample catalogue (`npm run dev`, see the store's README).

## What works today, and what doesn't yet

The store was built to the full plan; the ERP side of the connection is being built in parts.

| | Status |
|---|---|
| Shop menu (departments, groups, header bar) | Works |
| Products and product pages | **Not yet.** The ERP sends products in a different shape from the one the store expects; pages fail to load. Part 1. |
| Collection points | **Not yet.** Part 1. |
| Checkout: holds, orders, M-Pesa prompt, payment status | **Not yet.** Part 2. |
| Returns, trade-ins, Lipa Pole Pole, exchanges, business portal | Later parts |

**Until part 1 is built, keep `ERP_BASE_URL` empty** so the store uses its sample
catalogue. You can still do steps 1–3 now to check the key and the connection.

## 1. Create the store's key in the test ERP

1. Sign in to `https://test-erp.deed.co.ke` (site password, then your ERP login).
2. Settings → Partner API → new key, name it `Local store`, tick **Online store**.
3. Copy the key. It is shown **once**; afterwards only its first characters are listed.
4. Settings → Online store: arrange the departments, short header names, how many
   show in the bar, and Deed Care+. Save.

Use a separate key for each computer or person, so one can be revoked without the others.

## 2. Check the connection from your computer

In a terminal on your computer, with the key in place of `PASTE-KEY`:

```bash
curl -sS https://test-erp.deed.co.ke/api/public/v1/commerce/menu -H "Authorization: Bearer PASTE-KEY" | head -c 400
```

You should see `{"departments":[…` with your departments. Instead:

- `401` with "A valid API key is required": the key is wrong or revoked.
- `403` with "not allowed to read the store catalogue": the key does not have **Online store** ticked.
- an HTML page asking for a password: the request is not reaching `/api/public/`; check the address.
- no answer: the test ERP is not running (`pm2 status` on the server) or DNS is not set yet.

## 3. Store settings (`.env.local` in the store folder)

```
SITE_ENV=staging
SITE_URL=http://localhost:3000

# Leave empty until part 1 is built (sample catalogue). Then:
# ERP_BASE_URL=https://test-erp.deed.co.ke
ERP_BASE_URL=
ERP_API_KEY=PASTE-KEY
# Only used when the store is hosted (the ERP cannot reach your computer): leave empty locally.
ERP_WEBHOOK_SECRET=
```

- Keep `.env.local` out of Git (it already is in the store's `.gitignore`); never paste the key into chat or a ticket.
- `SITE_ENV=staging` keeps search engines out and allows the sample catalogue.
- No address without `https://`, no trailing slash.

After changing `.env.local`, stop and start `npm run dev` again.

## 4. When part 1 is built: browse real products

1. Set `ERP_BASE_URL=https://test-erp.deed.co.ke` in `.env.local` and restart `npm run dev`.
2. The "Sample catalogue" strip disappears; menu, departments and product pages show the
   test ERP's catalogue.
3. Change a price or stock in the test ERP, then refresh the store page. Locally the store
   does not receive the ERP's change signal; a refresh fetches the latest.

## 5. When part 2 is built: a test order with M-Pesa

1. On the test ERP server, `.env` has the **Safaricom sandbox** M-Pesa keys (`TEST_ERP.md`, step 5).
2. In the local store, add a product to the cart and check out with a Safaricom sandbox test number.
3. The prompt and callback go through the test ERP; the store shows the payment once the ERP has booked it.
4. The order appears in the test ERP. No real money moves and no customer gets a message
   (the test ERP only messages `TEST_MESSAGES_ALLOWED_TO`).

## Going back to the sample catalogue

Empty `ERP_BASE_URL` in `.env.local` and restart `npm run dev`.

## Troubleshooting

| What you see | Likely cause |
|---|---|
| "Sample catalogue" strip still shows | `ERP_BASE_URL` empty, or `npm run dev` not restarted |
| Every page says the ERP can't be reached | Test ERP stopped, wrong address, or key missing (`ERP_API_KEY is not set`) |
| `401` from the ERP | Key wrong or revoked |
| `403` from the ERP | Online store not ticked on the key |
| Menu loads, product pages fail | Part 1 not built yet: empty `ERP_BASE_URL` |
| Prices don't change after editing in the ERP | Refresh the page (no change signal reaches a local store) |
