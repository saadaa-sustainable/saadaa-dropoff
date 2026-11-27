-- Applied 27 Nov 2026 to Supabase project saadaa-dropoff-dashboard (lbytvoxmbzwpodcdypwp).
-- Store for the website drop-off bot. The Apps Script collector writes one run per
-- 3-hour window through public.ingest_run; the dashboard reads server-side only.

-- One row per reported 3-hour window. A re-run of the same window replaces the old row.
create table public.runs (
  id bigint generated always as identity primary key,
  window_start timestamptz not null,
  window_end timestamptz not null,
  logged_at timestamptz not null default now(),
  is_test boolean not null default false,
  data_state text not null check (data_state in ('ok', 'incomplete', 'no_data')),
  baselines_used smallint not null default 0,
  sessions integer,                       -- all GA4 sessions in the window
  transactions integer,
  revenue numeric(14, 2),
  page_view_sessions integer not null default 0,
  baseline_page_view_sessions numeric,
  clarity_status text,
  clarity_note text,
  settings jsonb not null default '{}'::jsonb,
  constraint runs_window_uniq unique (window_start, window_end)
);
create index runs_window_start_idx on public.runs (window_start desc);

create table public.funnel_steps (
  run_id bigint not null references public.runs (id) on delete cascade,
  device text not null,                   -- 'all devices', 'mobile', 'desktop', ...
  step_index smallint not null,           -- 0 = Visits ... 6 = Purchase
  event_name text not null,
  label text not null,
  sessions integer not null,
  baseline_avg numeric,
  rate numeric,                           -- conversion from previous step
  baseline_rate numeric,
  change numeric,                         -- relative change vs baseline
  flag text not null default '' check (flag in ('', 'up', 'down')),
  primary key (run_id, device, step_index)
);

create table public.page_stats (
  run_id bigint not null references public.runs (id) on delete cascade,
  path text not null,
  device text not null,
  views integer not null,                 -- sessions with page_view
  add_to_cart integer not null,
  rate numeric,
  baseline_views_avg numeric,
  baseline_rate numeric,
  change numeric,
  impact numeric,                         -- carts gained or lost vs baseline
  is_product boolean not null default false,
  is_watched boolean not null default false,
  flag text not null default '' check (flag in ('', 'up', 'down')),
  primary key (run_id, path, device)
);
create index page_stats_path_idx on public.page_stats (path);

create table public.clarity_stats (
  run_id bigint not null references public.runs (id) on delete cascade,
  url text not null,
  device text not null,
  sessions integer not null,
  rage_pct numeric,
  dead_pct numeric,
  script_error_pct numeric,
  quickback_pct numeric,
  score numeric,
  primary key (run_id, url, device)
);

-- Every flag the Slack bot raised.
create view public.alerts with (security_invoker = true) as
select r.id as run_id, r.window_start, r.window_end, 'funnel'::text as kind,
       f.device, null::text as path, f.label as step,
       f.rate, f.baseline_rate, f.change, f.flag as direction, f.sessions as volume
from public.funnel_steps f
join public.runs r on r.id = f.run_id
where f.flag <> ''
union all
select r.id, r.window_start, r.window_end, 'page'::text,
       p.device, p.path, 'Add to cart'::text,
       p.rate, p.baseline_rate, p.change, p.flag, p.views
from public.page_stats p
join public.runs r on r.id = p.run_id
where p.flag <> '';

-- Only server-side code with the secret key reads or writes these tables.
alter table public.runs enable row level security;
alter table public.funnel_steps enable row level security;
alter table public.page_stats enable row level security;
alter table public.clarity_stats enable row level security;
revoke all on public.alerts from anon, authenticated;

-- Atomic write of one run from the Apps Script collector.
create or replace function public.ingest_run(p jsonb)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  rid bigint;
begin
  delete from public.runs
  where window_start = (p->>'window_start')::timestamptz
    and window_end = (p->>'window_end')::timestamptz;

  insert into public.runs (window_start, window_end, is_test, data_state, baselines_used,
    sessions, transactions, revenue, page_view_sessions, baseline_page_view_sessions,
    clarity_status, clarity_note, settings)
  values ((p->>'window_start')::timestamptz, (p->>'window_end')::timestamptz,
    coalesce((p->>'is_test')::boolean, false), p->>'data_state',
    coalesce((p->>'baselines_used')::smallint, 0),
    (p->>'sessions')::integer, (p->>'transactions')::integer, (p->>'revenue')::numeric,
    coalesce((p->>'page_view_sessions')::integer, 0), (p->>'baseline_page_view_sessions')::numeric,
    p->>'clarity_status', p->>'clarity_note', coalesce(p->'settings', '{}'::jsonb))
  returning id into rid;

  insert into public.funnel_steps (run_id, device, step_index, event_name, label, sessions,
    baseline_avg, rate, baseline_rate, change, flag)
  select rid, x.device, x.step_index, x.event_name, x.label, x.sessions,
    x.baseline_avg, x.rate, x.baseline_rate, x.change, coalesce(x.flag, '')
  from jsonb_to_recordset(coalesce(p->'funnel', '[]'::jsonb)) as x(device text,
    step_index smallint, event_name text, label text, sessions integer, baseline_avg numeric,
    rate numeric, baseline_rate numeric, change numeric, flag text);

  insert into public.page_stats (run_id, path, device, views, add_to_cart, rate,
    baseline_views_avg, baseline_rate, change, impact, is_product, is_watched, flag)
  select rid, x.path, x.device, x.views, x.add_to_cart, x.rate, x.baseline_views_avg,
    x.baseline_rate, x.change, x.impact, coalesce(x.is_product, false),
    coalesce(x.is_watched, false), coalesce(x.flag, '')
  from jsonb_to_recordset(coalesce(p->'pages', '[]'::jsonb)) as x(path text, device text,
    views integer, add_to_cart integer, rate numeric, baseline_views_avg numeric,
    baseline_rate numeric, change numeric, impact numeric, is_product boolean,
    is_watched boolean, flag text);

  insert into public.clarity_stats (run_id, url, device, sessions, rage_pct, dead_pct,
    script_error_pct, quickback_pct, score)
  select rid, x.url, x.device, x.sessions, x.rage_pct, x.dead_pct, x.script_error_pct,
    x.quickback_pct, x.score
  from jsonb_to_recordset(coalesce(p->'clarity', '[]'::jsonb)) as x(url text, device text,
    sessions integer, rage_pct numeric, dead_pct numeric, script_error_pct numeric,
    quickback_pct numeric, score numeric);

  return rid;
end;
$$;

revoke execute on function public.ingest_run(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_run(jsonb) to service_role;
