-- SAADAA drop-off store, all in schema "dropoff" so it never clashes with other apps
-- sharing the Supabase project. Equivalent to supabase/migrations/* applied in order
-- (which target "public" in the original project).
--
-- Access: only service_role (the dashboard server and the Apps Script bot, both using
-- the secret key). anon and authenticated get nothing; RLS is on with no policies.
-- After applying: Project Settings -> API -> Exposed schemas -> add "dropoff".

create schema if not exists dropoff;
revoke all on schema dropoff from public, anon, authenticated;
grant usage on schema dropoff to service_role;

create table dropoff.runs (
  id bigint generated always as identity primary key,
  window_start timestamptz not null,
  window_end timestamptz not null,
  logged_at timestamptz not null default now(),
  is_test boolean not null default false,
  data_state text not null check (data_state in ('ok', 'incomplete', 'no_data')),
  baselines_used smallint not null default 0,
  sessions integer,
  transactions integer,
  revenue numeric(14,2),
  page_view_sessions integer not null default 0,
  baseline_page_view_sessions numeric,
  clarity_status text,
  clarity_note text,
  settings jsonb not null default '{}'::jsonb,
  clarity_set text,
  clarity_meta jsonb,
  yesterday_sessions integer,
  yesterday_page_view_sessions integer,
  constraint runs_window_uniq unique (window_start, window_end)
);
create index runs_window_start_idx on dropoff.runs (window_start desc);

create table dropoff.funnel_steps (
  run_id bigint not null references dropoff.runs (id) on delete cascade,
  device text not null,
  step_index smallint not null,
  event_name text not null,
  label text not null,
  sessions integer not null,
  baseline_avg numeric,
  rate numeric,
  baseline_rate numeric,
  change numeric,
  flag text not null default '' check (flag in ('', 'up', 'down')),
  yesterday_sessions integer,
  yesterday_rate numeric,
  primary key (run_id, device, step_index)
);

create table dropoff.page_stats (
  run_id bigint not null references dropoff.runs (id) on delete cascade,
  path text not null,
  device text not null,
  views integer not null,
  add_to_cart integer not null,
  rate numeric,
  baseline_views_avg numeric,
  baseline_rate numeric,
  change numeric,
  impact numeric,
  is_product boolean not null default false,
  is_watched boolean not null default false,
  flag text not null default '' check (flag in ('', 'up', 'down')),
  yesterday_views integer,
  yesterday_add_to_cart integer,
  primary key (run_id, path, device)
);
create index page_stats_path_idx on dropoff.page_stats (path);

create table dropoff.clarity_segments (
  run_id bigint not null references dropoff.runs (id) on delete cascade,
  seg_key text not null,
  dimension_set text not null,
  page text,
  device text,
  browser text,
  os text,
  source text,
  medium text,
  channel text,
  campaign text,
  sessions integer not null,
  bot_sessions integer,
  distinct_users integer,
  pages_per_session numeric,
  rage_pct numeric,
  dead_pct numeric,
  quickback_pct numeric,
  script_error_pct numeric,
  error_click_pct numeric,
  excessive_scroll_pct numeric,
  scroll_depth numeric,
  total_time numeric,
  active_time numeric,
  score numeric,
  raw_rows integer,
  sample_sessions integer,
  primary key (run_id, seg_key)
);
create index clarity_segments_page_idx on dropoff.clarity_segments (page) where page is not null;
create index clarity_segments_set_idx on dropoff.clarity_segments (dimension_set);

create table dropoff.traffic_stats (
  run_id bigint not null references dropoff.runs (id) on delete cascade,
  dimension text not null check (dimension in ('source_medium', 'campaign', 'landing_page', 'region', 'visitor_type', 'landing_template')),
  value text not null,
  sessions integer not null,
  add_to_cart integer not null default 0,
  checkout integer not null default 0,
  purchase integer not null default 0,
  y_sessions integer,
  y_add_to_cart integer,
  y_checkout integer,
  y_purchase integer,
  primary key (run_id, dimension, value)
);
create index traffic_stats_dim_idx on dropoff.traffic_stats (dimension, value);

create table dropoff.collection_stats (
  run_id bigint not null references dropoff.runs (id) on delete cascade,
  collection text not null,
  views integer not null,
  product_clicks integer not null default 0,
  y_views integer,
  y_product_clicks integer,
  top_products jsonb not null default '[]'::jsonb,
  primary key (run_id, collection)
);

create table dropoff.removal_stats (
  run_id bigint not null references dropoff.runs (id) on delete cascade,
  scope text not null check (scope in ('device', 'page')),
  value text not null,
  add_sessions integer not null default 0,
  remove_sessions integer not null default 0,
  y_add_sessions integer,
  y_remove_sessions integer,
  primary key (run_id, scope, value)
);

create table dropoff.search_stats (
  run_id bigint not null references dropoff.runs (id) on delete cascade,
  term text not null,
  searches integer not null default 0,
  product_clicks integer not null default 0,
  add_to_cart integer not null default 0,
  y_searches integer,
  y_product_clicks integer,
  y_add_to_cart integer,
  primary key (run_id, term)
);

create table dropoff.watch_items (
  id bigint generated always as identity primary key,
  path text not null unique check (path ~ '^/' and length(path) <= 200),
  note text check (length(note) <= 300),
  changed_on date,
  added_by text,
  created_at timestamptz not null default now()
);

create table dropoff.campaigns (
  id bigint generated always as identity primary key,
  name text not null check (length(name) between 1 and 80),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  note text check (length(note) <= 300),
  added_by text,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index campaigns_time_idx on dropoff.campaigns (starts_at, ends_at);

do $$
declare t text;
begin
  foreach t in array array['runs', 'funnel_steps', 'page_stats', 'clarity_segments', 'traffic_stats',
    'collection_stats', 'removal_stats', 'search_stats', 'watch_items', 'campaigns'] loop
    execute format('alter table dropoff.%I enable row level security', t);
  end loop;
end $$;

-- Every flag the Slack bot posted (funnel steps and product pages).
create view dropoff.alerts with (security_invoker = true) as
  select r.id as run_id, r.window_start, r.window_end, 'funnel'::text as kind, f.device,
    null::text as path, f.label as step, f.rate, f.baseline_rate, f.change,
    f.flag as direction, f.sessions as volume
  from dropoff.funnel_steps f join dropoff.runs r on r.id = f.run_id
  where f.flag <> ''
  union all
  select r.id, r.window_start, r.window_end, 'page', p.device, p.path, 'Add to cart',
    p.rate, p.baseline_rate, p.change, p.flag, p.views
  from dropoff.page_stats p join dropoff.runs r on r.id = p.run_id
  where p.flag <> '';

create or replace function dropoff.ingest_run(p jsonb)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  rid bigint;
begin
  delete from dropoff.runs
  where window_start = (p->>'window_start')::timestamptz
    and window_end = (p->>'window_end')::timestamptz;

  insert into dropoff.runs (window_start, window_end, is_test, data_state, baselines_used,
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

  insert into dropoff.funnel_steps (run_id, device, step_index, event_name, label, sessions,
    baseline_avg, rate, baseline_rate, change, flag, yesterday_sessions, yesterday_rate)
  select rid, x.device, x.step_index, x.event_name, x.label, x.sessions,
    x.baseline_avg, x.rate, x.baseline_rate, x.change, coalesce(x.flag, ''),
    x.yesterday_sessions, x.yesterday_rate
  from jsonb_to_recordset(coalesce(p->'funnel', '[]'::jsonb)) as x(device text,
    step_index smallint, event_name text, label text, sessions integer, baseline_avg numeric,
    rate numeric, baseline_rate numeric, change numeric, flag text,
    yesterday_sessions integer, yesterday_rate numeric);

  insert into dropoff.page_stats (run_id, path, device, views, add_to_cart, rate,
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

  insert into dropoff.clarity_segments (run_id, seg_key, dimension_set, page, device, browser,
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

  insert into dropoff.traffic_stats (run_id, dimension, value, sessions, add_to_cart, checkout,
    purchase, y_sessions, y_add_to_cart, y_checkout, y_purchase)
  select rid, x.dimension, x.value, x.sessions, coalesce(x.add_to_cart, 0),
    coalesce(x.checkout, 0), coalesce(x.purchase, 0), x.y_sessions, x.y_add_to_cart,
    x.y_checkout, x.y_purchase
  from jsonb_to_recordset(coalesce(p->'traffic', '[]'::jsonb)) as x(dimension text,
    value text, sessions integer, add_to_cart integer, checkout integer, purchase integer,
    y_sessions integer, y_add_to_cart integer, y_checkout integer, y_purchase integer);

  insert into dropoff.collection_stats (run_id, collection, views, product_clicks, y_views,
    y_product_clicks, top_products)
  select rid, x.collection, x.views, coalesce(x.product_clicks, 0), x.y_views,
    x.y_product_clicks, coalesce(x.top_products, '[]'::jsonb)
  from jsonb_to_recordset(coalesce(p->'collections', '[]'::jsonb)) as x(collection text,
    views integer, product_clicks integer, y_views integer, y_product_clicks integer,
    top_products jsonb);

  insert into dropoff.removal_stats (run_id, scope, value, add_sessions, remove_sessions,
    y_add_sessions, y_remove_sessions)
  select rid, x.scope, x.value, coalesce(x.add_sessions, 0), coalesce(x.remove_sessions, 0),
    x.y_add_sessions, x.y_remove_sessions
  from jsonb_to_recordset(coalesce(p->'removals', '[]'::jsonb)) as x(scope text, value text,
    add_sessions integer, remove_sessions integer, y_add_sessions integer, y_remove_sessions integer);

  insert into dropoff.search_stats (run_id, term, searches, product_clicks, add_to_cart,
    y_searches, y_product_clicks, y_add_to_cart)
  select rid, x.term, coalesce(x.searches, 0), coalesce(x.product_clicks, 0),
    coalesce(x.add_to_cart, 0), x.y_searches, x.y_product_clicks, x.y_add_to_cart
  from jsonb_to_recordset(coalesce(p->'searches', '[]'::jsonb)) as x(term text, searches integer,
    product_clicks integer, add_to_cart integer, y_searches integer, y_product_clicks integer,
    y_add_to_cart integer);

  return rid;
end;
$$;


create or replace function dropoff.removal_totals(run_ids bigint[])
returns table (scope text, value text, add_sessions bigint, remove_sessions bigint,
  y_add_sessions bigint, y_remove_sessions bigint, runs bigint)
language sql
stable
set search_path = ''
as $$
  select r.scope, r.value, sum(r.add_sessions), sum(r.remove_sessions),
    sum(r.y_add_sessions), sum(r.y_remove_sessions), count(*)
  from dropoff.removal_stats r
  where r.run_id = any(run_ids)
  group by r.scope, r.value
  order by sum(r.remove_sessions) desc, sum(r.add_sessions) desc
  limit 600;
$$;

create or replace function dropoff.search_totals(run_ids bigint[])
returns table (term text, searches bigint, product_clicks bigint, add_to_cart bigint,
  y_searches bigint, y_product_clicks bigint, y_add_to_cart bigint, runs bigint)
language sql
stable
set search_path = ''
as $$
  select s.term, sum(s.searches), sum(s.product_clicks), sum(s.add_to_cart),
    sum(s.y_searches), sum(s.y_product_clicks), sum(s.y_add_to_cart), count(*)
  from dropoff.search_stats s
  where s.run_id = any(run_ids)
  group by s.term
  order by sum(s.searches) + sum(s.product_clicks) desc
  limit 500;
$$;


revoke all on all tables in schema dropoff from public, anon, authenticated;
revoke all on all functions in schema dropoff from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema dropoff to service_role;
grant usage, select on all sequences in schema dropoff to service_role;
grant execute on all functions in schema dropoff to service_role;
