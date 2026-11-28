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
