-- Applied 28 Nov 2026 to saadaa-dropoff-dashboard (lbytvoxmbzwpodcdypwp).
-- Traffic and collection breakdowns per run (with yesterday's same slot), and the
-- dashboard-managed watch list the bot reads each run.

create table public.traffic_stats (
  run_id bigint not null references public.runs (id) on delete cascade,
  dimension text not null check (dimension in ('source_medium', 'campaign', 'landing_page', 'region')),
  value text not null,
  sessions integer not null,              -- sessions with a page_view
  add_to_cart integer not null default 0,
  checkout integer not null default 0,
  purchase integer not null default 0,
  y_sessions integer,
  y_add_to_cart integer,
  y_checkout integer,
  y_purchase integer,
  primary key (run_id, dimension, value)
);
create index traffic_stats_dim_idx on public.traffic_stats (dimension, value);

create table public.collection_stats (
  run_id bigint not null references public.runs (id) on delete cascade,
  collection text not null,               -- e.g. /collections/cotton-trousers
  views integer not null,
  product_clicks integer not null default 0,
  y_views integer,
  y_product_clicks integer,
  top_products jsonb not null default '[]'::jsonb,  -- [{product, clicks}] most clicked from here
  primary key (run_id, collection)
);

create table public.watch_items (
  id bigint generated always as identity primary key,
  path text not null unique check (path ~ '^/' and length(path) <= 200),
  note text check (length(note) <= 300),
  changed_on date,
  added_by text,
  created_at timestamptz not null default now()
);

alter table public.traffic_stats enable row level security;
alter table public.collection_stats enable row level security;
alter table public.watch_items enable row level security;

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
    yesterday_sessions, yesterday_page_view_sessions,
    clarity_status, clarity_note, clarity_set, clarity_meta, settings)
  values ((p->>'window_start')::timestamptz, (p->>'window_end')::timestamptz,
    coalesce((p->>'is_test')::boolean, false), p->>'data_state',
    coalesce((p->>'baselines_used')::smallint, 0),
    (p->>'sessions')::integer, (p->>'transactions')::integer, (p->>'revenue')::numeric,
    coalesce((p->>'page_view_sessions')::integer, 0), (p->>'baseline_page_view_sessions')::numeric,
    (p->>'yesterday_sessions')::integer, (p->>'yesterday_page_view_sessions')::integer,
    p->>'clarity_status', p->>'clarity_note', p->>'clarity_set', p->'clarity_meta',
    coalesce(p->'settings', '{}'::jsonb))
  returning id into rid;

  insert into public.funnel_steps (run_id, device, step_index, event_name, label, sessions,
    baseline_avg, rate, baseline_rate, change, flag, yesterday_sessions, yesterday_rate)
  select rid, x.device, x.step_index, x.event_name, x.label, x.sessions,
    x.baseline_avg, x.rate, x.baseline_rate, x.change, coalesce(x.flag, ''),
    x.yesterday_sessions, x.yesterday_rate
  from jsonb_to_recordset(coalesce(p->'funnel', '[]'::jsonb)) as x(device text,
    step_index smallint, event_name text, label text, sessions integer, baseline_avg numeric,
    rate numeric, baseline_rate numeric, change numeric, flag text,
    yesterday_sessions integer, yesterday_rate numeric);

  insert into public.page_stats (run_id, path, device, views, add_to_cart, rate,
    baseline_views_avg, baseline_rate, change, impact, is_product, is_watched, flag,
    yesterday_views, yesterday_add_to_cart)
  select rid, x.path, x.device, x.views, x.add_to_cart, x.rate, x.baseline_views_avg,
    x.baseline_rate, x.change, x.impact, coalesce(x.is_product, false),
    coalesce(x.is_watched, false), coalesce(x.flag, ''),
    x.yesterday_views, x.yesterday_add_to_cart
  from jsonb_to_recordset(coalesce(p->'pages', '[]'::jsonb)) as x(path text, device text,
    views integer, add_to_cart integer, rate numeric, baseline_views_avg numeric,
    baseline_rate numeric, change numeric, impact numeric, is_product boolean,
    is_watched boolean, flag text, yesterday_views integer, yesterday_add_to_cart integer);

  insert into public.clarity_segments (run_id, seg_key, dimension_set, page, device, browser,
    os, source, medium, channel, campaign, sessions, sample_sessions, bot_sessions, distinct_users,
    pages_per_session, rage_pct, dead_pct, quickback_pct, script_error_pct, error_click_pct,
    excessive_scroll_pct, scroll_depth, total_time, active_time, score, raw_rows)
  select rid, x.seg_key, x.dimension_set, x.page, x.device, x.browser, x.os, x.source,
    x.medium, x.channel, x.campaign, x.sessions, x.sample_sessions, x.bot_sessions, x.distinct_users,
    x.pages_per_session, x.rage_pct, x.dead_pct, x.quickback_pct, x.script_error_pct,
    x.error_click_pct, x.excessive_scroll_pct, x.scroll_depth, x.total_time, x.active_time,
    x.score, x.raw_rows
  from jsonb_to_recordset(coalesce(p->'clarity', '[]'::jsonb)) as x(seg_key text,
    dimension_set text, page text, device text, browser text, os text, source text,
    medium text, channel text, campaign text, sessions integer, sample_sessions integer,
    bot_sessions integer,
    distinct_users integer, pages_per_session numeric, rage_pct numeric, dead_pct numeric,
    quickback_pct numeric, script_error_pct numeric, error_click_pct numeric,
    excessive_scroll_pct numeric, scroll_depth numeric, total_time numeric,
    active_time numeric, score numeric, raw_rows integer);

  insert into public.traffic_stats (run_id, dimension, value, sessions, add_to_cart, checkout,
    purchase, y_sessions, y_add_to_cart, y_checkout, y_purchase)
  select rid, x.dimension, x.value, x.sessions, coalesce(x.add_to_cart, 0),
    coalesce(x.checkout, 0), coalesce(x.purchase, 0), x.y_sessions, x.y_add_to_cart,
    x.y_checkout, x.y_purchase
  from jsonb_to_recordset(coalesce(p->'traffic', '[]'::jsonb)) as x(dimension text,
    value text, sessions integer, add_to_cart integer, checkout integer, purchase integer,
    y_sessions integer, y_add_to_cart integer, y_checkout integer, y_purchase integer);

  insert into public.collection_stats (run_id, collection, views, product_clicks, y_views,
    y_product_clicks, top_products)
  select rid, x.collection, x.views, coalesce(x.product_clicks, 0), x.y_views,
    x.y_product_clicks, coalesce(x.top_products, '[]'::jsonb)
  from jsonb_to_recordset(coalesce(p->'collections', '[]'::jsonb)) as x(collection text,
    views integer, product_clicks integer, y_views integer, y_product_clicks integer,
    top_products jsonb);

  return rid;
end;
$$;

revoke execute on function public.ingest_run(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_run(jsonb) to service_role;
