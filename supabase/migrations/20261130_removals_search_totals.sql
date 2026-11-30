-- Totals over several runs (24 hours, 7 days) for the Cart and Search pages. Summed in the
-- database because a week of rows is far more than one PostgREST response (1,000 rows).
-- Yesterday columns sum only where present; null when no run in the set had them.

create or replace function public.removal_totals(run_ids bigint[])
returns table (scope text, value text, add_sessions bigint, remove_sessions bigint,
  y_add_sessions bigint, y_remove_sessions bigint, runs bigint)
language sql
stable
set search_path = ''
as $$
  select r.scope, r.value, sum(r.add_sessions), sum(r.remove_sessions),
    sum(r.y_add_sessions), sum(r.y_remove_sessions), count(*)
  from public.removal_stats r
  where r.run_id = any(run_ids)
  group by r.scope, r.value
  order by sum(r.remove_sessions) desc, sum(r.add_sessions) desc
  limit 600;
$$;

create or replace function public.search_totals(run_ids bigint[])
returns table (term text, searches bigint, product_clicks bigint, add_to_cart bigint,
  y_searches bigint, y_product_clicks bigint, y_add_to_cart bigint, runs bigint)
language sql
stable
set search_path = ''
as $$
  select s.term, sum(s.searches), sum(s.product_clicks), sum(s.add_to_cart),
    sum(s.y_searches), sum(s.y_product_clicks), sum(s.y_add_to_cart), count(*)
  from public.search_stats s
  where s.run_id = any(run_ids)
  group by s.term
  order by sum(s.searches) + sum(s.product_clicks) desc
  limit 500;
$$;

revoke execute on function public.removal_totals(bigint[]) from public, anon, authenticated;
revoke execute on function public.search_totals(bigint[]) from public, anon, authenticated;
grant execute on function public.removal_totals(bigint[]) to service_role;
grant execute on function public.search_totals(bigint[]) to service_role;
