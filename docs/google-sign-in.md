# Setting up Google sign-in

How to turn on "Continue with Google" for AGOVA ([ADR-0011](decisions/ADR-0011-oauth-sign-in.md)). Google sign-in is optional: without it, AGOVA uses email and password only.

What users get once it is on:

- Invited and existing users sign in with the Google account that has the same email. Google never creates AGOVA accounts.
- Only Gmail addresses and Google Workspace accounts are trusted. Anyone else signs in with a password.
- Users connect and disconnect Google on `/account`.

The Google Cloud steps below follow Google's help pages as of December 2026. Google renames console pages from time to time; if a label differs, the [Google Auth Platform help](https://support.google.com/cloud/answer/15544987) has the current one.

## Local development

You need a Google account that can create Google Cloud projects. A personal Gmail account works.

### 1. Create a project and set up Google Auth Platform

1. Open the [Google Cloud console](https://console.cloud.google.com/) and create a project, for example `agova-dev`.
2. Open **Google Auth Platform** ([console.cloud.google.com/auth/overview](https://console.cloud.google.com/auth/overview)) and click **Get started**.
3. Fill in:
   - **App name:** `AGOVA (development)`.
   - **User support email:** your own address.
   - **Audience:** **External**. Do not choose **Personal**: it lets only the account that created it sign in, and it cannot be changed later. **Internal** is only for one Google Workspace organization.
   - **Contact information:** your own address. Google sends notices about the project there.
4. Finish the setup. The app starts with the publishing status **Testing**.

AGOVA asks only for the basic `openid`, `email` and `profile` scopes. With only these scopes, Google does not require test users to be listed and does not end their sign-in after 7 days. Listing yourself as a test user under **Audience** does no harm.

### 2. Create the OAuth client

1. In Google Auth Platform, open **Clients** and click **Create client**.
2. **Application type:** **Web application**. Name it, for example `AGOVA local`.
3. Under **Authorized redirect URIs**, add exactly:

   ```
   http://localhost:3000/api/auth/callback/google
   ```

   Google allows `http` only for `localhost`. Scheme, host, port and path must match exactly, with no trailing slash. **Authorized JavaScript origins** are not needed: the browser never talks to Google directly.
4. Click **Create**. **Copy the client secret now.** Google shows it in full only when it is created. Later you can only add a new secret and disable the old one.

A new or changed redirect URI can take from 5 minutes to a few hours to work.

Google deletes OAuth clients that have not been used for six months. A deleted client can be restored for 30 days.

### 3. Configure AGOVA

Put both values in the repository's `.env` (never commit it):

```bash
GOOGLE_CLIENT_ID=<the client ID, ending in .apps.googleusercontent.com>
GOOGLE_CLIENT_SECRET=<the client secret>
```

Set both or neither: the API refuses to start with only one. Then restart the API:

- Docker stack: `pnpm app:up` (it rebuilds and restarts).
- `pnpm dev`: stop it and start it again.

The API logs `Sign-in providers configured` with `"google":true`, and http://localhost:3000/sign-in shows **Continue with Google**.

AGOVA runs on `localhost:3000` in both modes. Using another address means setting `BETTER_AUTH_URL` to it and adding `<BETTER_AUTH_URL>/api/auth/callback/google` as a redirect URI.

### 4. Try it

1. Invite your own Gmail address:

   ```bash
   # Docker stack
   docker compose exec api node dist/create-user.js --email you@gmail.com --name "Your Name"
   # pnpm dev
   pnpm --filter @agova/api user:create --email you@gmail.com --name "Your Name"
   ```

2. On http://localhost:3000/sign-in, choose **Continue with Google** and pick that account. You land on `/account`, with Google shown as connected.

## Troubleshooting

| What you see | Why | Fix |
|---|---|---|
| No **Continue with Google** button | The API does not have both variables, or was not restarted | Check `.env`, restart the API, look for `"google":true` in its log |
| Google says `redirect_uri_mismatch` | The redirect URI in Google differs from AGOVA's address | Add `<BETTER_AUTH_URL>/api/auth/callback/google` exactly; wait a few minutes |
| Google says `org_internal` | The audience is **Internal** and the account is outside that organization | Use **External** |
| Google says `client_user_mismatch` | The audience is **Personal** | Create a new project with **External** |
| AGOVA: "No AGOVA account uses this Google email…" | Nobody invited this email | Invite it first; Google sign-in never creates accounts |
| AGOVA: "This Google account cannot sign in to AGOVA. Only Gmail and Google Workspace accounts can…" | The Google account uses another provider's address (for example Yahoo), or Google has not verified it | Sign in with a password |
| AGOVA: "Google sign-in was cancelled." | The user went back at Google's screen | Try again |
| AGOVA: "Google sign-in did not work." | Anything else, such as an expired or reused sign-in attempt | Try again; the API log has the details, without codes or tokens |

## Before production

Production is blocked until these exist (ADR-0011):

1. **AGOVA's own domain.** Prove you own it in [Google Search Console](https://search.google.com/search-console), then add it under **Branding → Authorized domains**.
2. **A homepage and a privacy policy on that domain.** Google requires both for every external production app. The homepage must describe AGOVA, not just show a sign-in form, and must link to the privacy policy. Enter both links under **Branding → App domain**. The privacy policy is also an open Data Privacy Act item.
3. **A production client.** Use a separate project or client for production, with the redirect URI `https://<domain>/api/auth/callback/google`, and set `BETTER_AUTH_URL` to `https://<domain>`. Keep its secret in the server's environment only.
4. **Publish.** Under **Audience**, click **Publish app**. Because AGOVA uses only basic scopes, Google's app verification is not required. To show AGOVA's name and logo on Google's screen instead of just the domain, complete **Verify branding** under **Branding**.
5. **Data Privacy Act review:** add Google as a processor of sign-in data, alongside Resend.
