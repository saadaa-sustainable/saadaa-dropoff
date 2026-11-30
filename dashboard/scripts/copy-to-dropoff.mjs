// One-off copy of the drop-off store from the original project (schema public) to the
// shared shopify-product-lister project (schema dropoff), keeping ids. Safe to run again:
// rows that already exist are skipped, so a second run picks up windows stored since.
//
//   node --env-file=.env.local scripts/copy-to-dropoff.mjs
//
// .env.local needs SUPABASE_URL / SUPABASE_SECRET_KEY (source) and
// TARGET_SUPABASE_URL / TARGET_SUPABASE_SECRET_KEY (target). Keys are never printed.
import { createClient } from '@supabase/supabase-js';

const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set in .env.local`);
  return v;
};
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const source = createClient(env('SUPABASE_URL'), env('SUPABASE_SECRET_KEY'), { ...opts, db: { schema: 'public' } });
const target = createClient(env('TARGET_SUPABASE_URL'), env('TARGET_SUPABASE_SECRET_KEY'), { ...opts, db: { schema: 'dropoff' } });
if (env('SUPABASE_URL') === env('TARGET_SUPABASE_URL')) throw new Error('Source and target are the same project.');

// Parents first. Order columns make paging stable.
const TABLES = [
  ['runs', 'id'],
  ['funnel_steps', 'run_id,device,step_index'],
  ['page_stats', 'run_id,path,device'],
  ['clarity_segments', 'run_id,seg_key'],
  ['traffic_stats', 'run_id,dimension,value'],
  ['collection_stats', 'run_id,collection'],
  ['removal_stats', 'run_id,scope,value'],
  ['search_stats', 'run_id,term'],
  ['watch_items', 'id'],
  ['campaigns', 'id'],
];
const PAGE = 1000;
const BATCH = 500;

async function count(client, table) {
  const { count: n, error } = await client.from(table).select('*', { count: 'exact', head: true });
  if (error) throw new Error(`count ${table}: ${error.message}`);
  return n;
}

for (const [table, order] of TABLES) {
  let read = 0;
  let inserted = 0;
  for (let from = 0; ; from += PAGE) {
    let q = source.from(table).select('*');
    for (const col of order.split(',')) q = q.order(col, { ascending: true });
    const { data, error } = await q.range(from, from + PAGE - 1);
    if (error) throw new Error(`read ${table}: ${error.message}`);
    for (let i = 0; i < data.length; i += BATCH) {
      const { data: n, error: e } = await target.rpc('import_rows', { tbl: table, rows: data.slice(i, i + BATCH) });
      if (e) throw new Error(`write ${table}: ${e.message}`);
      inserted += n;
    }
    read += data.length;
    if (data.length < PAGE) break;
  }
  const [src, dst] = await Promise.all([count(source, table), count(target, table)]);
  console.log(`${table.padEnd(17)} read ${String(read).padStart(6)}  new ${String(inserted).padStart(6)}  source ${src}  target ${dst}${src === dst ? '' : '  <-- differs'}`);
}

const { data: finish, error: fe } = await target.rpc('import_finish');
if (fe) throw new Error(`import_finish: ${fe.message}`);
console.log(finish);
