-- Applied 27 Nov 2026 to saadaa-dropoff-dashboard (lbytvoxmbzwpodcdypwp).
-- Smallest per-metric sample behind the reported percentages. Each Clarity metric
-- returns its own 1,000-row subset, so this can be far below sessions.
alter table public.clarity_segments add column sample_sessions integer;

-- ingest_run(p jsonb) re-created with sample_sessions added to the clarity_segments
-- insert (column list and jsonb_to_recordset definition); otherwise identical to
-- 20261127_clarity_segments.sql.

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
    clarity_status, clarity_note, clarity_set, clarity_meta, settings)
  values ((p->>'window_start')::timestamptz, (p->>'window_end')::timestamptz,
    coalesce((p->>'is_test')::boolean, false), p->>'data_state',
    coalesce((p->>'baselines_used')::smallint, 0),
    (p->>'sessions')::integer, (p->>'transactions')::integer, (p->>'revenue')::numeric,
    coalesce((p->>'page_view_sessions')::integer, 0), (p->>'baseline_page_view_sessions')::numeric,
    p->>'clarity_status', p->>'clarity_note', p->>'clarity_set', p->'clarity_meta',
    coalesce(p->'settings', '{}'::jsonb))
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

  return rid;
end;
$$;

revoke execute on function public.ingest_run(jsonb) from public, anon, authenticated;
grant execute on function public.ingest_run(jsonb) to service_role;
