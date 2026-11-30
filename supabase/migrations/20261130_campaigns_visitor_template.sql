-- Campaign calendar: sale periods, so a "vs yesterday" comparison that crosses a sale
-- boundary is labelled instead of looking like a failure. Edited on the dashboard and
-- read by the bot for its Slack note.
create table public.campaigns (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 1 and 80),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  note text check (length(note) <= 300),
  added_by text,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index campaigns_time_idx on public.campaigns (starts_at, ends_at);
alter table public.campaigns enable row level security;

-- End time is not published in IST on the storefront (CRO report BF-10); midnight after
-- 29 Nov is assumed and can be corrected on the Campaigns page.
insert into public.campaigns (name, starts_at, ends_at, note, added_by) values
  ('Black Friday: Buy 2 Get 1 free', '2026-11-27 00:00:00+05:30', '2026-11-30 00:00:00+05:30',
   'Sitewide B2G1. End time assumed: correct it if the sale ended at a different hour.', 'seed');

-- Two more traffic breakdowns: new vs returning visitors and landing page template.
alter table public.traffic_stats drop constraint traffic_stats_dimension_check;
alter table public.traffic_stats add constraint traffic_stats_dimension_check
  check (dimension in ('source_medium', 'campaign', 'landing_page', 'region', 'visitor_type', 'landing_template'));
