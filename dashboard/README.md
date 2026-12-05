# SAADAA drop-off dashboard

Next.js 16 app that shows what the Apps Script drop-off bot stores in Supabase
(project `shopify-product-lister`, schema `dropoff`): the 3-hour GA4 funnel, flagged product pages, Clarity
frustration signals and every alert. Styled after Shopify admin.

The browser never talks to Supabase, GA4 or Clarity. Pages are rendered on the
server with the Supabase secret key, and every data read first checks for a
signed-in `@saadaa.in` Google account.

## Pages

| Page | Source |
|---|---|
| Overview | latest run: sessions, orders, revenue, conversion, AOV, funnel; 7-day trends |
| Funnel | any stored window, per device, plus flagged product pages |
| Frustration | latest Clarity breakdown of each kind (page, traffic source, browser & OS, campaign) |
| Alerts | `alerts` view, last 1/7/30 days |

Collections, Checkout, Traffic and Watch list need live GA4 queries through a
service account and come next.

## Run locally

```bash
npm install
# put the Supabase secret key in .env.local (SUPABASE_SECRET_KEY=...)
npm run dev
```

Without the three `AUTH_*` variables, local development runs with sign-in off.
A production build without them refuses to serve any page.

## Google sign-in

1. Google Cloud Console → APIs & Services → OAuth consent screen: User type **Internal**
   (limits sign-in to the saadaa.in Workspace).
2. Credentials → Create credentials → OAuth client ID → Web application.
   Authorised redirect URIs:
   - `http://localhost:3000/api/auth/callback/google`
   - `https://<your-vercel-domain>/api/auth/callback/google`
3. Put the client ID and secret in `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.
4. `AUTH_SECRET`: any long random string, e.g. `npx auth secret`.

## Deploy on Vercel

1. Import this folder as a project (root directory `dashboard`), framework Next.js.
2. Environment variables: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_SCHEMA` (`dropoff`), `AUTH_SECRET`,
   `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, optionally `CLARITY_PROJECT_URL`.
3. Deploy, then add the production callback URL to the OAuth client.
