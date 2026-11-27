# SAADAA website drop-off bot and dashboard

Shows where customers drop off on saadaa.in.

| Folder | What it is |
|---|---|
| `apps-script/Code.gs` | Google Apps Script bot. Every 3 hours it reads GA4 (3-hour funnel vs the same slot yesterday and last week) and Microsoft Clarity (frustration signals, rotating breakdowns), posts to Slack and stores the run in Supabase. This file is the master copy: edit here, then paste into the Apps Script project. |
| `supabase/migrations/` | Schema of the Supabase project `saadaa-dropoff-dashboard` (tables `runs`, `funnel_steps`, `page_stats`, `clarity_segments`, view `alerts`, function `ingest_run`). |
| `dashboard/` | Next.js dashboard in the Shopify admin style, for Vercel. See `dashboard/README.md`. |

Secrets live only in Apps Script properties, `dashboard/.env.local` (git-ignored) and
Vercel environment variables.
