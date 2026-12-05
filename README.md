# SAADAA website drop-off bot and dashboard

Shows where customers drop off on saadaa.in.

| Folder | What it is |
|---|---|
| `apps-script/Code.gs` | Google Apps Script bot. Every 3 hours it reads GA4 (3-hour funnel vs the same slot yesterday and last week) and Microsoft Clarity (frustration signals, rotating breakdowns), posts to Slack and stores the run in Supabase. This file is the master copy: edit here, then paste into the Apps Script project. |
| `supabase/dropoff_schema.sql` | The live store: schema `dropoff` in the shared Supabase project `shopify-product-lister` (runs, funnel, pages, Clarity, traffic, collections, cart removals, search, watch list, campaigns; view `alerts`; functions `ingest_run`, `removal_totals`, `search_totals`). Service role only. |
| `supabase/migrations/` | History: the same schema built step by step in the original project `saadaa-dropoff-dashboard` (schema `public`), deleted 5 Dec 2026 after the move. |
| `dashboard/` | Next.js dashboard in the Shopify admin style, for Vercel. See `dashboard/README.md`. |

Secrets live only in Apps Script properties, `dashboard/.env.local` (git-ignored) and
Vercel environment variables.
