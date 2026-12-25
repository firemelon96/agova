# Setting up online payments (PayMongo)

How to turn on online deposits for AGOVA ([ADR-0005](decisions/ADR-0005-payments-paymongo-business-accounts.md)). Online payments are optional. Without them, guests pay on the day, and services with a deposit cannot be booked online.

How it works:

- Each business connects **its own** PayMongo account on its Payments page (`/o/<id>/payments`, owner only). Money goes straight to the business. AGOVA never holds it.
- A guest booking a service with a deposit gets a 15-minute hold and pays on PayMongo's hosted checkout page (card, GCash, Maya, QR Ph). AGOVA never sees card details.
- Only PayMongo's signed webhook, or AGOVA asking PayMongo directly when the hold ends, marks a deposit paid. A guest coming back from PayMongo's page proves nothing.
- Refunds are made in the PayMongo dashboard and recorded in AGOVA as manual refunds.

## 1. Turn payments on for the AGOVA server

Set these in `.env` (see [README](../README.md#environment-variables)):

| Variable | Value |
|---|---|
| `PAYMENT_KEYS_SECRET` | At least 32 random characters, for example from `openssl rand -hex 32`. It encrypts every business's PayMongo keys. Keep it secret and back it up: if you lose or change it, every business has to connect again. |
| `WEBHOOK_BASE_URL` | The public https origin PayMongo sends webhooks to. If unset, `BETTER_AUTH_URL` is used. |

Without `PAYMENT_KEYS_SECRET`, payments are off: the Payments page says so and the API answers 503.

Webhooks reach the web app at `<WEBHOOK_BASE_URL>/api/v1/webhooks/paymongo/<organizationId>/<token>`. The token is random and new at each connect, so each connection has its own webhook and signing secret (PayMongo keeps one webhook per address and cannot delete it; ADR-0005 decision 3). A connection made before 2026-12-18 keeps the address without a token until it reconnects. The web app's `/api` proxy passes them on to the API unchanged.

The address is fixed when the business connects. If `WEBHOOK_BASE_URL` changes (a new tunnel address, a new domain), PayMongo keeps sending to the old one: disconnect and connect again.

## 2. Local development

PayMongo refuses a checkout whose return links are not https (seen 2026-12-24: `success_url must be a valid https URL`; its public docs do not state this rule), and it cannot deliver webhooks to `localhost`. Guests on `http://localhost:3000` then read "Online payment could not be started for this booking", and the API logs `checkout.start_failed` with `invalid_request_body` and `httpsReturn: false`. You need a tunnel that gives the web app (port 3000) a public https address, for example `cloudflared tunnel --url http://localhost:3000` or `ngrok http 3000`.

1. Start the tunnel and set `WEBHOOK_BASE_URL`, `BETTER_AUTH_URL` and `CORS_ALLOWED_ORIGINS` to its https origin, with no path or trailing slash. Restart `pnpm dev`, and open the site at the tunnel's address, on this computer too (Google sign-in does not work there; email sign-in does).
2. In the PayMongo dashboard, stay in **test mode** and copy the test keys (`pk_test_…` and `sk_test_…`). The Payments page tells owners where they are: Developers, then API keys.
3. Sign in to AGOVA as the organization's owner. Open **Payments** and connect the keys. The API checks them with PayMongo, registers a webhook for `checkout_session.payment.paid` at the address above, and stores the keys encrypted. Connecting, replacing and disconnecting all need a sign-in within the last 15 minutes.
4. Give a published, instant service a deposit (1–100%) in its service settings.
5. Book it from the public page (`/b/<slug>`) and pay with one of PayMongo's test cards or test e-wallet flows.

The tunnel address changes each time a quick tunnel restarts. When it does, update the three settings, restart `pnpm dev` and connect the keys again ("Replace keys"), so that PayMongo gets the new webhook address.

`next dev` reads `BETTER_AUTH_URL` and also allows that host for its hot-reload connection, without which pages never start. Put `BETTER_AUTH_URL` and `CORS_ALLOWED_ORIGINS` back to `http://localhost:3000` afterwards.

If a webhook does not arrive, a paid deposit is still confirmed when its hold ends: the sweep asks PayMongo about the checkout. It just takes up to 15 minutes.

Tests and browser checks use a PayMongo stand-in through `PAYMONGO_API_URL`. This variable is for development only and is refused in production.

## 3. What to check with real test keys

The code follows PayMongo's documentation. These points were checked only against a stand-in (ADR-0005) and need a run with real test keys:

- **Webhook signature and event shape** (checked 2026-12-07 with card and QR Ph): a paid test checkout confirms the booking within seconds. A paid event that arrives without its payment makes AGOVA ask PayMongo at once (`webhook.checkout_read` in the log). If it stays "confirming", look in the API log for `webhook.bad_signature`, `webhook.unreadable` or `webhook.mode_mismatch`; a working one logs `webhook.processed`.
- **Event ids:** if the same event id arrives on two businesses' webhooks, each one is processed once.
- **Expiry:** leave a test checkout unpaid for 15 minutes. The booking becomes `EXPIRED`, its seats come back, and the checkout page no longer accepts payment.
- **Late webhook:** pay, then stop the tunnel before the webhook arrives. When the hold ends, the sweep should confirm the booking.
- **Hosted flow** (checked 2026-12-08 on a phone and a laptop through ngrok, and 2026-12-25 with a tour on staging): pay and come back to the booking link. Also try "back" from PayMongo's page and a cancelled payment.

## 4. Going live

Before a business connects live keys (`pk_live_…`, `sk_live_…`):

- Confirm PayMongo's terms allow a platform to use a merchant's keys (ADR-0005, still open).
- Use a production deployment with a public https address, and set `WEBHOOK_BASE_URL` to it (PD-007). In production the API refuses to start with payments on and a non-https webhook address.
- Go through the payments item in the ADR-0009 production checklist.
- The business must have finished PayMongo's own activation for live payments.

A production server (`NODE_ENV=production`, as in the Docker images) takes live keys only: test keys are refused when connecting, and a test account already stored there takes no deposits. Use test keys on a development server (`pnpm dev`). Note that the local Docker stack runs in production mode, so connecting test keys there is refused; an account connected before this rule keeps its test mode but stops taking deposits until live keys are connected.
