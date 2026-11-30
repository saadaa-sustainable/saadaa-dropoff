import 'server-only';
import { db } from './db';
import { requireViewer } from './viewer';

/* Postgres numeric comes back from PostgREST as a string; normalise here once. */
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export type DataState = 'ok' | 'incomplete' | 'no_data';
export type Flag = '' | 'up' | 'down';
export const CLARITY_SETS = ['pages', 'traffic', 'tech', 'campaign'] as const;
export type ClaritySet = (typeof CLARITY_SETS)[number];

/**
 * What the dashboard compares a window with. Runs stored from 28 Nov 2026 carry
 * yesterday's same slot; older runs only have the yesterday + last week average.
 */
export type Comparison = 'yesterday' | 'usual';

/** "yesterday" or "usual", for labels next to the comparison figures. */
export const cmpLabel = (run: Run) => (run.comparison === 'yesterday' ? 'yesterday' : 'usual');

export type Run = {
  id: number;
  windowStart: string;
  windowEnd: string;
  loggedAt: string;
  isTest: boolean;
  dataState: DataState;
  sessions: number | null;
  pageViewSessions: number;
  comparison: Comparison;
  /** Sessions in the comparison window (yesterday's slot, or the usual average). */
  cmpSessions: number | null;
  clarityStatus: string | null;
  clarityNote: string | null;
  claritySet: ClaritySet | null;
  clarityMeta: { truncated?: boolean; sessions_covered?: number; segments?: number } | null;
  thresholds: { funnelPct: number; minStage: number; pagePct: number; minPage: number };
};

export type FunnelStep = {
  device: string;
  stepIndex: number;
  label: string;
  sessions: number;
  rate: number | null;
  cmpSessions: number | null;
  cmpRate: number | null;
  change: number | null;
  flag: Flag;
};

export type PageStat = {
  path: string;
  device: string;
  views: number;
  addToCart: number;
  rate: number | null;
  cmpViews: number | null;
  cmpRate: number | null;
  change: number | null;
  /** Carts gained or lost against the comparison rate. */
  impact: number | null;
  isWatched: boolean;
  flag: Flag;
};

export type ClaritySegment = {
  key: string;
  page: string | null;
  device: string | null;
  browser: string | null;
  os: string | null;
  source: string | null;
  medium: string | null;
  channel: string | null;
  campaign: string | null;
  sessions: number;
  sampleSessions: number | null;
  rage: number | null;
  dead: number | null;
  quickback: number | null;
  script: number | null;
  errorClick: number | null;
  scrollDepth: number | null;
  activeTime: number | null;
  score: number | null;
};

export type Alert = {
  runId: number;
  windowStart: string;
  windowEnd: string;
  kind: 'funnel' | 'page';
  device: string;
  path: string | null;
  step: string;
  rate: number | null;
  baselineRate: number | null;
  change: number | null;
  direction: 'up' | 'down';
  volume: number | null;
};

type Row = Record<string, unknown>;

function toRun(r: Row): Run {
  const yesterdayPv = num(r.yesterday_page_view_sessions);
  const comparison: Comparison = yesterdayPv !== null ? 'yesterday' : 'usual';
  const s = (r.settings ?? {}) as Record<string, unknown>;
  return {
    id: Number(r.id),
    windowStart: String(r.window_start),
    windowEnd: String(r.window_end),
    loggedAt: String(r.logged_at),
    isTest: Boolean(r.is_test),
    dataState: r.data_state as DataState,
    sessions: num(r.sessions),
    pageViewSessions: Number(r.page_view_sessions ?? 0),
    comparison,
    cmpSessions: comparison === 'yesterday' ? num(r.yesterday_sessions) : null,
    clarityStatus: (r.clarity_status as string) ?? null,
    clarityNote: (r.clarity_note as string) ?? null,
    claritySet: (r.clarity_set as ClaritySet) ?? null,
    clarityMeta: (r.clarity_meta as Run['clarityMeta']) ?? null,
    thresholds: {
      funnelPct: (num(s.funnel_change_pct) ?? 25) / 100,
      minStage: num(s.min_stage_sessions) ?? 30,
      pagePct: (num(s.page_change_pct) ?? 30) / 100,
      minPage: num(s.min_page_sessions) ?? 40,
    },
  };
}

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Could not load ${what}: ${res.error.message}`);
  return res.data as T;
}

const relChange = (now: number | null, then: number | null) =>
  now !== null && then !== null && then > 0 ? (now - then) / then : null;

function flagFor(change: number | null, pct: number, enough: boolean, run: Run): Flag {
  if (change === null || !enough || run.dataState !== 'ok') return '';
  return change <= -pct ? 'down' : change >= pct ? 'up' : '';
}

/** Runs whose window started in the last `days` days, oldest first. */
export async function getRuns(days: number): Promise<Run[]> {
  await requireViewer();
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const rows = check<Row[]>(
    await db().from('runs').select('*').gte('window_start', since)
      .order('window_start', { ascending: true }).limit(1000),
    'runs',
  );
  return rows.map(toRun);
}

/**
 * Scheduled runs are stitched end to start, but a manual testRun can overlap them.
 * For trends keep one run per stretch of time: scheduled beats test, newer beats older.
 */
type Windowed = { windowStart: string; windowEnd: string; isTest: boolean; loggedAt: string };
export function nonOverlapping<T extends Windowed>(runs: T[]): T[] {
  const better = (a: T, b: T) =>
    a.isTest !== b.isTest ? !a.isTest : a.loggedAt > b.loggedAt;
  const kept: T[] = [];
  for (const r of [...runs].sort((a, b) => a.windowStart.localeCompare(b.windowStart))) {
    const last = kept[kept.length - 1];
    if (last && new Date(r.windowStart) < new Date(last.windowEnd)) {
      if (better(r, last)) kept[kept.length - 1] = r;
    } else {
      kept.push(r);
    }
  }
  return kept;
}

export async function getRun(id?: number): Promise<Run | null> {
  await requireViewer();
  let q = db().from('runs').select('*');
  q = id ? q.eq('id', id) : q.order('window_end', { ascending: false }).order('logged_at', { ascending: false });
  const rows = check<Row[]>(await q.limit(1), 'run');
  return rows.length ? toRun(rows[0]) : null;
}

/** Funnel steps for every device, compared with yesterday's slot (or the usual average). */
export async function getFunnel(run: Run): Promise<FunnelStep[]> {
  await requireViewer();
  const rows = check<Row[]>(
    await db().from('funnel_steps').select('*').eq('run_id', run.id)
      .order('device').order('step_index'),
    'funnel',
  );
  const y = run.comparison === 'yesterday';
  const steps = rows.map((r) => ({
    device: String(r.device),
    stepIndex: Number(r.step_index),
    label: String(r.label),
    sessions: Number(r.sessions),
    rate: num(r.rate),
    cmpSessions: y ? num(r.yesterday_sessions) : num(r.baseline_avg),
    cmpRate: y ? num(r.yesterday_rate) : num(r.baseline_rate),
    change: null as number | null,
    flag: '' as Flag,
  }));
  for (const s of steps) {
    if (s.stepIndex === 0) continue;
    const prev = steps.find((p) => p.device === s.device && p.stepIndex === s.stepIndex - 1);
    s.change = relChange(s.rate, s.cmpRate);
    const enough = (prev?.sessions ?? 0) >= run.thresholds.minStage && (prev?.cmpSessions ?? 0) >= run.thresholds.minStage;
    s.flag = flagFor(s.change, run.thresholds.funnelPct, enough, run);
  }
  return steps;
}

/** One funnel step's rate across runs (all devices), for trend charts. */
export async function getStepTrend(runIds: number[], stepIndex: number): Promise<Map<number, number | null>> {
  await requireViewer();
  if (!runIds.length) return new Map();
  const rows = check<Row[]>(
    await db().from('funnel_steps').select('run_id, rate').in('run_id', runIds)
      .eq('device', 'all devices').eq('step_index', stepIndex),
    'step trend',
  );
  return new Map(rows.map((r) => [Number(r.run_id), num(r.rate)]));
}

export async function getPageStats(run: Run, onlyFlagged: boolean): Promise<PageStat[]> {
  await requireViewer();
  const rows = check<Row[]>(
    await db().from('page_stats').select('*').eq('run_id', run.id).limit(500),
    'pages',
  );
  const y = run.comparison === 'yesterday';
  const t = run.thresholds;
  const all = rows.map((r): PageStat => {
    const views = Number(r.views);
    const atc = Number(r.add_to_cart);
    const rate = views > 0 ? atc / views : null;
    const yViews = num(r.yesterday_views);
    const yAtc = num(r.yesterday_add_to_cart);
    const cmpViews = y ? yViews : num(r.baseline_views_avg);
    const cmpRate = y ? (yViews && yAtc !== null ? yAtc / yViews : null) : num(r.baseline_rate);
    const change = relChange(rate, cmpRate);
    const enough = Boolean(r.is_product) && views >= t.minPage && (cmpViews ?? 0) >= t.minPage;
    return {
      path: String(r.path),
      device: String(r.device),
      views,
      addToCart: atc,
      rate,
      cmpViews,
      cmpRate,
      change,
      impact: rate !== null && cmpRate !== null ? Math.abs(cmpRate - rate) * views : null,
      isWatched: Boolean(r.is_watched),
      flag: flagFor(change, t.pagePct, enough, run),
    };
  });
  all.sort((a, b) => (b.impact ?? 0) - (a.impact ?? 0));
  return onlyFlagged ? all.filter((p) => p.flag !== '' || p.isWatched) : all;
}

function toSegment(r: Row): ClaritySegment {
  return {
    key: String(r.seg_key),
    page: (r.page as string) ?? null,
    device: (r.device as string) ?? null,
    browser: (r.browser as string) ?? null,
    os: (r.os as string) ?? null,
    source: (r.source as string) ?? null,
    medium: (r.medium as string) ?? null,
    channel: (r.channel as string) ?? null,
    campaign: (r.campaign as string) ?? null,
    sessions: Number(r.sessions),
    sampleSessions: num(r.sample_sessions),
    rage: num(r.rage_pct),
    dead: num(r.dead_pct),
    quickback: num(r.quickback_pct),
    script: num(r.script_error_pct),
    errorClick: num(r.error_click_pct),
    scrollDepth: num(r.scroll_depth),
    activeTime: num(r.active_time),
    score: num(r.score),
  };
}

async function segmentsOf(runId: number): Promise<ClaritySegment[]> {
  const rows = check<Row[]>(
    await db().from('clarity_segments').select('*').eq('run_id', runId)
      .order('sessions', { ascending: false }).limit(500),
    'Clarity segments',
  );
  return rows.map(toSegment);
}

/**
 * Newest run that fetched this Clarity breakdown, plus the same breakdown from about
 * a day earlier. The rotation repeats daily, so that run covers the 24 hours before.
 */
export async function getClarity(set: ClaritySet): Promise<{
  run: Run; segments: ClaritySegment[]; previous: { run: Run; byKey: Map<string, ClaritySegment> } | null;
} | null> {
  await requireViewer();
  const runs = check<Row[]>(
    await db().from('runs').select('*').eq('clarity_set', set).eq('clarity_status', 'ok')
      .order('logged_at', { ascending: false }).limit(1),
    'Clarity run',
  );
  if (!runs.length) return null;
  const run = toRun(runs[0]);
  const at = new Date(run.loggedAt).getTime();
  const prevRows = check<Row[]>(
    await db().from('runs').select('*').eq('clarity_set', set).eq('clarity_status', 'ok')
      .gte('logged_at', new Date(at - 30 * 3600000).toISOString())
      .lte('logged_at', new Date(at - 18 * 3600000).toISOString())
      .order('logged_at', { ascending: false }).limit(1),
    'previous Clarity run',
  );
  const [segments, prevSegments] = await Promise.all([
    segmentsOf(run.id),
    prevRows.length ? segmentsOf(Number(prevRows[0].id)) : Promise.resolve([]),
  ]);
  const previous = prevRows.length
    ? { run: toRun(prevRows[0]), byKey: new Map(prevSegments.map((s) => [s.key, s])) }
    : null;
  return { run, segments, previous };
}

export async function getAlerts(days: number, limit = 300): Promise<Alert[]> {
  await requireViewer();
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const rows = check<Row[]>(
    await db().from('alerts').select('*').gte('window_start', since)
      .order('window_start', { ascending: false }).limit(limit),
    'alerts',
  );
  return rows.map((r) => ({
    runId: Number(r.run_id),
    windowStart: String(r.window_start),
    windowEnd: String(r.window_end),
    kind: r.kind as Alert['kind'],
    device: String(r.device),
    path: (r.path as string) ?? null,
    step: String(r.step),
    rate: num(r.rate),
    baselineRate: num(r.baseline_rate),
    change: num(r.change),
    direction: r.direction as Alert['direction'],
    volume: num(r.volume),
  }));
}

/* ---------- Traffic, checkout, collections, watch list ---------- */

export const TRAFFIC_DIMENSIONS = ['source_medium', 'campaign', 'landing_template', 'landing_page', 'visitor_type', 'region'] as const;
export type TrafficDimension = (typeof TRAFFIC_DIMENSIONS)[number];

export type TrafficRow = {
  value: string;
  sessions: number;
  addToCart: number;
  checkout: number;
  purchase: number;
  /** Yesterday's same slot; null for runs stored before 28 Nov 2026. */
  y: { sessions: number; addToCart: number; checkout: number; purchase: number } | null;
};

export async function getTraffic(runId: number, dimension: TrafficDimension): Promise<TrafficRow[]> {
  await requireViewer();
  const rows = check<Row[]>(
    await db().from('traffic_stats').select('*').eq('run_id', runId).eq('dimension', dimension)
      .order('sessions', { ascending: false }).limit(300),
    'traffic',
  );
  return rows.map((r) => ({
    value: String(r.value),
    sessions: Number(r.sessions),
    addToCart: Number(r.add_to_cart),
    checkout: Number(r.checkout),
    purchase: Number(r.purchase),
    y: r.y_sessions === null || r.y_sessions === undefined ? null : {
      sessions: Number(r.y_sessions),
      addToCart: Number(r.y_add_to_cart ?? 0),
      checkout: Number(r.y_checkout ?? 0),
      purchase: Number(r.y_purchase ?? 0),
    },
  }));
}

export type CollectionRow = {
  collection: string;
  views: number;
  productClicks: number;
  yViews: number | null;
  yProductClicks: number | null;
  topProducts: { product: string; clicks: number }[];
};

export async function getCollections(runId: number): Promise<CollectionRow[]> {
  await requireViewer();
  const rows = check<Row[]>(
    await db().from('collection_stats').select('*').eq('run_id', runId)
      .order('views', { ascending: false }).limit(300),
    'collections',
  );
  return rows.map((r) => ({
    collection: String(r.collection),
    views: Number(r.views),
    productClicks: Number(r.product_clicks),
    yViews: num(r.y_views),
    yProductClicks: num(r.y_product_clicks),
    topProducts: Array.isArray(r.top_products) ? (r.top_products as { product: string; clicks: number }[]) : [],
  }));
}

/** Sessions per funnel step (all devices) for several runs: runId -> stepIndex -> sessions. */
export async function getStepSessions(runIds: number[]): Promise<Map<number, Map<number, number>>> {
  await requireViewer();
  const out = new Map<number, Map<number, number>>();
  if (!runIds.length) return out;
  const rows = check<Row[]>(
    await db().from('funnel_steps').select('run_id, step_index, sessions').in('run_id', runIds)
      .eq('device', 'all devices'),
    'step sessions',
  );
  for (const r of rows) {
    const id = Number(r.run_id);
    if (!out.has(id)) out.set(id, new Map());
    out.get(id)!.set(Number(r.step_index), Number(r.sessions));
  }
  return out;
}

/* ---------- Cart removals and search (one window, or totals over 24 h / 7 days) ---------- */

export const PERIODS = { window: 0, '24h': 24, '7d': 168 } as const;
export type Period = keyof typeof PERIODS;
export const isPeriod = (v: unknown): v is Period => typeof v === 'string' && v in PERIODS;

/** The run itself, or the non-overlapping runs that ended within `period` before its end. */
export async function runsFor(run: Run, period: Period): Promise<Run[]> {
  const hours = PERIODS[period];
  if (!hours) return [run];
  const end = new Date(run.windowEnd).getTime();
  const all = await getRuns(Math.ceil(hours / 24) + 2);
  return nonOverlapping(all.filter((r) =>
    new Date(r.windowEnd).getTime() <= end && new Date(r.windowStart).getTime() >= end - hours * 3600000));
}

/** Sums yesterday columns; null when none of the runs had them. */
const ySum = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export type RemovalRow = {
  value: string; addSessions: number; removeSessions: number;
  yAddSessions: number | null; yRemoveSessions: number | null; runs: number;
};

export async function getRemovals(runIds: number[]): Promise<{ device: RemovalRow[]; page: RemovalRow[] }> {
  await requireViewer();
  const out = { device: [] as RemovalRow[], page: [] as RemovalRow[] };
  if (!runIds.length) return out;
  const rows = check<Row[]>(await db().rpc('removal_totals', { run_ids: runIds }), 'cart removals');
  for (const r of rows) {
    const row: RemovalRow = {
      value: String(r.value),
      addSessions: Number(r.add_sessions),
      removeSessions: Number(r.remove_sessions),
      yAddSessions: ySum(r.y_add_sessions),
      yRemoveSessions: ySum(r.y_remove_sessions),
      runs: Number(r.runs),
    };
    if (r.scope === 'device') out.device.push(row);
    else out.page.push(row);
  }
  return out;
}

export type SearchRow = {
  term: string; searches: number; productClicks: number; addToCart: number;
  y: { searches: number; productClicks: number; addToCart: number } | null; runs: number;
};

export async function getSearches(runIds: number[]): Promise<SearchRow[]> {
  await requireViewer();
  if (!runIds.length) return [];
  const rows = check<Row[]>(await db().rpc('search_totals', { run_ids: runIds }), 'searches');
  return rows.map((r) => ({
    term: String(r.term),
    searches: Number(r.searches),
    productClicks: Number(r.product_clicks),
    addToCart: Number(r.add_to_cart),
    y: r.y_searches === null || r.y_searches === undefined ? null : {
      searches: Number(r.y_searches),
      productClicks: Number(r.y_product_clicks ?? 0),
      addToCart: Number(r.y_add_to_cart ?? 0),
    },
    runs: Number(r.runs),
  }));
}

/* ---------- Campaign calendar ---------- */

export type Campaign = { id: number; name: string; startsAt: string; endsAt: string; note: string | null; addedBy: string | null };

export async function getCampaigns(): Promise<Campaign[]> {
  await requireViewer();
  const rows = check<Row[]>(await db().from('campaigns').select('*').order('starts_at', { ascending: false }).limit(200), 'campaigns');
  return rows.map((r) => ({
    id: Number(r.id),
    name: String(r.name),
    startsAt: String(r.starts_at),
    endsAt: String(r.ends_at),
    note: (r.note as string) ?? null,
    addedBy: (r.added_by as string) ?? null,
  }));
}

/** Campaigns that overlap [start, end), shifted back by `hoursBack`. */
export function campaignsIn(campaigns: Campaign[], start: string, end: string, hoursBack = 0): Campaign[] {
  const s = new Date(start).getTime() - hoursBack * 3600000;
  const e = new Date(end).getTime() - hoursBack * 3600000;
  return campaigns.filter((c) => new Date(c.startsAt).getTime() < e && new Date(c.endsAt).getTime() > s);
}

/** Name of the campaign running during a window, for trend points. */
export const campaignAt = (campaigns: Campaign[], start: string, end: string) =>
  campaignsIn(campaigns, start, end)[0]?.name ?? null;

/**
 * Whether this window and the window(s) it is compared with fall in different campaigns.
 * Yesterday's slot for the dashboard; the "usual" comparison also uses last week's slot.
 */
export function campaignShift(run: Run, campaigns: Campaign[]) {
  const ids = (cs: Campaign[]) => cs.map((c) => c.id).sort().join(',');
  const now = campaignsIn(campaigns, run.windowStart, run.windowEnd);
  const backs = run.comparison === 'yesterday' ? [24] : [24, 168];
  const before = backs.map((h) => campaignsIn(campaigns, run.windowStart, run.windowEnd, h));
  const differs = before.some((b) => ids(b) !== ids(now));
  const beforeAll = [...new Map(before.flat().map((c) => [c.id, c])).values()];
  return differs ? { now, before: beforeAll } : null;
}

export type WatchItem = { id: number; path: string; note: string | null; changedOn: string | null; addedBy: string | null };

export async function getWatchItems(): Promise<WatchItem[]> {
  await requireViewer();
  const rows = check<Row[]>(await db().from('watch_items').select('*').order('created_at', { ascending: false }), 'watch list');
  return rows.map((r) => ({
    id: Number(r.id),
    path: String(r.path),
    note: (r.note as string) ?? null,
    changedOn: (r.changed_on as string) ?? null,
    addedBy: (r.added_by as string) ?? null,
  }));
}

export type WatchPoint = {
  runId: number; windowStart: string; windowEnd: string; isTest: boolean; loggedAt: string;
  views: number; addToCart: number;
};

/** Every stored window's sessions and add-to-carts on pages matching `path` (all devices). */
export async function getWatchHistory(path: string, days: number): Promise<WatchPoint[]> {
  await requireViewer();
  const since = new Date(Date.now() - days * 86400000).toISOString();
  // Escape LIKE wildcards so a path is matched literally.
  const pattern = '%' + path.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
  const rows = check<Row[]>(
    await db().from('page_stats')
      .select('views, add_to_cart, runs!inner(id, window_start, window_end, is_test, logged_at)')
      .ilike('path', pattern).gte('runs.window_start', since).limit(5000),
    'watch history',
  );
  const byRun = new Map<number, WatchPoint>();
  for (const r of rows) {
    const run = r.runs as Row;
    const id = Number(run.id);
    const pt = byRun.get(id) ?? {
      runId: id, windowStart: String(run.window_start), windowEnd: String(run.window_end),
      isTest: Boolean(run.is_test), loggedAt: String(run.logged_at), views: 0, addToCart: 0,
    };
    pt.views += Number(r.views);
    pt.addToCart += Number(r.add_to_cart);
    byRun.set(id, pt);
  }
  return nonOverlapping([...byRun.values()]);
}
