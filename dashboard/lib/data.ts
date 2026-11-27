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

export type Run = {
  id: number;
  windowStart: string;
  windowEnd: string;
  loggedAt: string;
  isTest: boolean;
  dataState: DataState;
  baselinesUsed: number;
  sessions: number | null;
  transactions: number | null;
  revenue: number | null;
  pageViewSessions: number;
  baselinePageViewSessions: number | null;
  clarityStatus: string | null;
  clarityNote: string | null;
  claritySet: ClaritySet | null;
  clarityMeta: { truncated?: boolean; sessions_covered?: number; segments?: number } | null;
};

export type FunnelStep = {
  device: string;
  stepIndex: number;
  label: string;
  sessions: number;
  baselineAvg: number | null;
  rate: number | null;
  baselineRate: number | null;
  change: number | null;
  flag: Flag;
};

export type PageStat = {
  path: string;
  device: string;
  views: number;
  addToCart: number;
  rate: number | null;
  baselineViewsAvg: number | null;
  baselineRate: number | null;
  change: number | null;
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
  return {
    id: Number(r.id),
    windowStart: String(r.window_start),
    windowEnd: String(r.window_end),
    loggedAt: String(r.logged_at),
    isTest: Boolean(r.is_test),
    dataState: r.data_state as DataState,
    baselinesUsed: Number(r.baselines_used ?? 0),
    sessions: num(r.sessions),
    transactions: num(r.transactions),
    revenue: num(r.revenue),
    pageViewSessions: Number(r.page_view_sessions ?? 0),
    baselinePageViewSessions: num(r.baseline_page_view_sessions),
    clarityStatus: (r.clarity_status as string) ?? null,
    clarityNote: (r.clarity_note as string) ?? null,
    claritySet: (r.clarity_set as ClaritySet) ?? null,
    clarityMeta: (r.clarity_meta as Run['clarityMeta']) ?? null,
  };
}

function check<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`Could not load ${what}: ${res.error.message}`);
  return res.data as T;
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
export function nonOverlapping(runs: Run[]): Run[] {
  const better = (a: Run, b: Run) =>
    a.isTest !== b.isTest ? !a.isTest : a.loggedAt > b.loggedAt;
  const kept: Run[] = [];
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

export async function getFunnel(runId: number): Promise<FunnelStep[]> {
  await requireViewer();
  const rows = check<Row[]>(
    await db().from('funnel_steps').select('*').eq('run_id', runId).order('step_index'),
    'funnel',
  );
  return rows.map((r) => ({
    device: String(r.device),
    stepIndex: Number(r.step_index),
    label: String(r.label),
    sessions: Number(r.sessions),
    baselineAvg: num(r.baseline_avg),
    rate: num(r.rate),
    baselineRate: num(r.baseline_rate),
    change: num(r.change),
    flag: (r.flag as Flag) ?? '',
  }));
}

export async function getPageStats(runId: number, onlyFlagged: boolean): Promise<PageStat[]> {
  await requireViewer();
  const rows = check<Row[]>(
    await db().from('page_stats').select('*').eq('run_id', runId)
      .order('impact', { ascending: false, nullsFirst: false }).limit(500),
    'pages',
  );
  const all = rows.map((r) => ({
    path: String(r.path),
    device: String(r.device),
    views: Number(r.views),
    addToCart: Number(r.add_to_cart),
    rate: num(r.rate),
    baselineViewsAvg: num(r.baseline_views_avg),
    baselineRate: num(r.baseline_rate),
    change: num(r.change),
    impact: num(r.impact),
    isWatched: Boolean(r.is_watched),
    flag: (r.flag as Flag) ?? '',
  }));
  return onlyFlagged ? all.filter((p) => p.flag !== '' || p.isWatched) : all;
}

/** Newest run that fetched this Clarity breakdown, plus its segments. */
export async function getClarity(set: ClaritySet): Promise<{ run: Run; segments: ClaritySegment[] } | null> {
  await requireViewer();
  const runs = check<Row[]>(
    await db().from('runs').select('*').eq('clarity_set', set).eq('clarity_status', 'ok')
      .order('logged_at', { ascending: false }).limit(1),
    'Clarity run',
  );
  if (!runs.length) return null;
  const run = toRun(runs[0]);
  const rows = check<Row[]>(
    await db().from('clarity_segments').select('*').eq('run_id', run.id)
      .order('sessions', { ascending: false }).limit(500),
    'Clarity segments',
  );
  const segments = rows.map((r) => ({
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
  }));
  return { run, segments };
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
