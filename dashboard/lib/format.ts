const TZ = 'Asia/Kolkata';

const intFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const inrFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const dayFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });

export const int = (n: number | null | undefined) => (n === null || n === undefined ? '–' : intFmt.format(n));
export const inr = (n: number | null | undefined) => (n === null || n === undefined ? '–' : inrFmt.format(n));

/** 0.3304 -> "33.0%" */
export const rate = (r: number | null | undefined, digits = 1) =>
  r === null || r === undefined ? '–' : (r * 100).toFixed(digits) + '%';

/** a ÷ b, or null when b is missing or zero. */
export const ratio = (a: number | null | undefined, b: number | null | undefined) =>
  a === null || a === undefined || !b ? null : a / b;

/** Relative change between two rates, or null when either is missing. */
export const relChange = (now: number | null, before: number | null) =>
  now === null || before === null || before === 0 ? null : (now - before) / before;

/** Clarity percentages are already 0-100. */
export const pct = (p: number | null | undefined, digits = 1) =>
  p === null || p === undefined ? '–' : p.toFixed(digits) + '%';

/** Relative change: 0.25 -> "+25%" */
export const change = (c: number | null | undefined) =>
  c === null || c === undefined ? '–' : (c >= 0 ? '+' : '−') + Math.abs(Math.round(c * 100)) + '%';

export const day = (iso: string) => dayFmt.format(new Date(iso));
export const time = (iso: string) => timeFmt.format(new Date(iso));

/** "27 Nov, 13:00–16:00 IST" */
export const windowLabel = (start: string, end: string) =>
  `${day(start)}, ${time(start)}–${time(end)} IST`;

export const seconds = (s: number | null | undefined) =>
  s === null || s === undefined ? '–' : s < 90 ? `${Math.round(s)} s` : `${(s / 60).toFixed(1)} min`;
