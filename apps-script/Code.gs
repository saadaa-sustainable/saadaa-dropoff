/**
 * SAADAA WEBSITE DROP-OFF BOT  (Google Apps Script)
 * ---------------------------------------------------------------------------
 * Every 3 hours this script:
 *   1. Works out a 3-hour window (shifted back by LAG_HOURS so GA4 has had
 *      time to process it).
 *   2. Pulls that window from GA4, plus the same slot yesterday and the same
 *      slot 7 days ago (the baseline).
 *   3. Compares funnel rates per device and add-to-cart rates per product page.
 *   4. Makes ONE Microsoft Clarity call (rolling 24 h) for frustration signals.
 *   5. Posts one message to Slack, stores the run in Supabase for the
 *      dashboard, and (optionally) logs it to a Sheet.
 *
 * SCRIPT PROPERTIES (Project Settings -> Script properties)
 *   Required:
 *     GA4_PROPERTY_ID        numeric GA4 property id, e.g. 312345678
 *     SLACK_WEBHOOK_URL      Slack incoming webhook URL
 *   Optional:
 *     CLARITY_API_TOKEN      Clarity Data Export token (skip Clarity if empty)
 *     LOG_SPREADSHEET_ID     Sheet id for the run log (skip logging if empty)
 *     SUPABASE_URL           https://<ref>.supabase.co (skip storing if empty)
 *     SUPABASE_SECRET_KEY    Supabase secret (service role) key; never share it
 *     SUPABASE_SCHEMA        schema holding the tables, e.g. dropoff (default public)
 *     WATCH_PATHS            comma-separated path fragments always shown,
 *                            e.g. /products/wide-leg-pants,/cart
 *     plus any key in DEFAULTS below to override it.
 *
 * ONE-TIME SETUP FUNCTIONS (run from the editor, in this order)
 *     testSlack()            posts a test message
 *     checkGa4Freshness()    shows how far behind GA4 is -> set LAG_HOURS
 *     testClarity()          OPTIONAL, uses 1 of the 10 daily Clarity calls
 *     testRun()              posts a real report now
 *     listEvents()           OPTIONAL, lists GA4 event names (finds GoKwik steps)
 *     installTrigger()       schedules runDropoffReport every 3 hours
 */

var DEFAULTS = {
  GA4_TIMEZONE: 'Asia/Kolkata',      // must match the GA4 property time zone
  WINDOW_HOURS: '3',
  LAG_HOURS: '4',                    // GA4 standard intraday data is 2-6 h behind
  MIN_STAGE_SESSIONS: '30',          // funnel step needs this many sessions to be judged
  MIN_PAGE_SESSIONS: '40',           // page needs this many sessions to be judged
  FUNNEL_CHANGE_PCT: '25',           // relative change that gets a flag on the funnel
  PAGE_CHANGE_PCT: '30',             // relative change that gets a flag on a page
  INCOMPLETE_RATIO: '0.4',           // below this share of normal traffic = GA4 not ready
  MAX_PAGE_ROWS: '8',
  CLARITY_MIN_SESSIONS: '100',       // segment needs this many sessions to reach Slack
  CLARITY_STORE_MIN_SESSIONS: '10',  // segment needs this many sessions to be stored
  CLARITY_MIN_METRIC_SESSIONS: '30', // a % needs this many sessions behind it, else blank
  MAX_STORED_CLARITY: '500',         // Clarity segments saved to Supabase per run
  CLARITY_FIXED_SET: '',             // pages | traffic | tech | campaign; empty = rotate
  CLARITY_MAX_CALLS_PER_DAY: '9',    // Clarity hard limit is 10
  MAX_STORED_PAGES: '500',           // page rows saved to Supabase per run
  EVENT_PAGE_VIEW: 'page_view',
  EVENT_VIEW_ITEM: 'view_item',
  EVENT_ADD_TO_CART: 'add_to_cart',
  EVENT_BEGIN_CHECKOUT: 'begin_checkout',
  EVENT_ADD_SHIPPING_INFO: 'add_shipping_info',
  EVENT_ADD_PAYMENT_INFO: 'add_payment_info',
  EVENT_PURCHASE: 'purchase',
  EVENT_REMOVE_FROM_CART: 'remove_from_cart',
  EVENT_SEARCH: 'search',
  PRODUCT_PATH_FRAGMENT: '/products/'
};

var HOUR_MS = 3600000;
var CLARITY_ENDPOINT = 'https://www.clarity.ms/export-data/api/v1/project-live-insights';

/* ========================================================================== */
/* ENTRY POINTS                                                               */
/* ========================================================================== */

/** Trigger target. Do not rename without re-running installTrigger(). */
function runDropoffReport() {
  run_(false);
}

/** Manual run: ignores the "already reported this window" check. */
function testRun() {
  run_(true);
}

function run_(force) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    console.warn('Another run is in progress. Skipping this one.');
    return;
  }
  var cfg = null;
  try {
    cfg = getConfig_();
    var props = PropertiesService.getScriptProperties();
    var lastEnd = Number(props.getProperty('STATE_LAST_WINDOW_END') || 0);
    var win = computeWindow_(Date.now(), cfg, force ? 0 : lastEnd);
    if (!win) {
      console.log('Window already reported. Nothing to do.');
      return;
    }

    loadWatchItems_(cfg).forEach(function (p) { if (cfg.WATCH.indexOf(p) === -1) cfg.WATCH.push(p); });
    cfg.CAMPAIGNS = loadCampaigns_(cfg);

    var windows = [win, shiftWindow_(win, 24), shiftWindow_(win, 168)];
    var funnels = [];
    var pages = [];
    for (var i = 0; i < windows.length; i++) {
      funnels.push(fetchFunnel_(cfg, windows[i]));
      pages.push(fetchPages_(cfg, windows[i]));
    }

    var totals = null;
    var totalsYesterday = null;
    try {
      totals = fetchTotals_(cfg, win);
      totalsYesterday = fetchTotals_(cfg, windows[1]);
    } catch (totalsErr) {
      console.error('GA4 totals failed (report continues without revenue): ' + totalsErr);
    }

    var exclude = baselineExclusions_(cfg, win);
    var funnelResult = analyzeFunnel_(cfg, funnels[0], [funnels[1], funnels[2]], exclude);
    var pageResult = analyzePages_(cfg, pages[0], [pages[1], pages[2]], funnelResult.incomplete, exclude);

    var clarity = { status: 'skipped', rows: [], note: '' };
    try {
      clarity = fetchClarity_(cfg, Date.now());
    } catch (clarityErr) {
      clarity = { status: 'error', rows: [], note: String(clarityErr && clarityErr.message || clarityErr) };
      console.error('Clarity failed: ' + clarity.note);
    }

    postReport_(cfg.SLACK_WEBHOOK_URL, buildMessages_(cfg, win, funnelResult, pageResult, clarity));

    // Only mark the window as done after Slack accepted the message.
    if (!force) props.setProperty('STATE_LAST_WINDOW_END', String(win.endMs));

    try {
      var extras = (cfg.SUPABASE_URL && cfg.SUPABASE_SECRET_KEY)
        ? fetchDashboardExtras_(cfg, win, windows[1]) : { traffic: [], collections: [] };
      storeRun_(cfg, win, force, funnelResult, pageResult, clarity, totals, totalsYesterday, extras);
    } catch (storeErr) {
      console.error('Supabase store failed (report was still sent): ' + storeErr);
    }

    try {
      logRun_(cfg, win, funnelResult);
    } catch (logErr) {
      console.error('Sheet logging failed (report was still sent): ' + logErr);
    }
  } catch (err) {
    var msg = String(err && err.message || err);
    console.error('Run failed: ' + msg + '\n' + (err && err.stack || ''));
    try {
      var hook = (cfg && cfg.SLACK_WEBHOOK_URL) ||
        PropertiesService.getScriptProperties().getProperty('SLACK_WEBHOOK_URL');
      if (hook) postSlack_(hook, ':warning: *Website drop-off bot failed*\n```' + msg.slice(0, 1500) + '```');
    } catch (ignore) {
      console.error('Could not report the failure to Slack: ' + ignore);
    }
    throw err; // keep it visible in the Apps Script Executions list
  } finally {
    lock.releaseLock();
  }
}

/* ========================================================================== */
/* CONFIG                                                                     */
/* ========================================================================== */

function getConfig_() {
  var stored = PropertiesService.getScriptProperties().getProperties();
  var cfg = {};
  var k;
  for (k in DEFAULTS) cfg[k] = DEFAULTS[k];
  for (k in stored) if (String(stored[k]).trim() !== '') cfg[k] = String(stored[k]).trim();

  var missing = [];
  if (!cfg.GA4_PROPERTY_ID) missing.push('GA4_PROPERTY_ID');
  if (!cfg.SLACK_WEBHOOK_URL) missing.push('SLACK_WEBHOOK_URL');
  if (missing.length) throw new Error('Missing Script Properties: ' + missing.join(', '));
  if (!/^\d+$/.test(cfg.GA4_PROPERTY_ID)) {
    throw new Error('GA4_PROPERTY_ID must be the numeric property id (not the G-XXXX measurement id).');
  }
  if (!/^https:\/\/hooks\.slack\.com\//.test(cfg.SLACK_WEBHOOK_URL)) {
    throw new Error('SLACK_WEBHOOK_URL must start with https://hooks.slack.com/');
  }

  var numeric = ['WINDOW_HOURS', 'LAG_HOURS', 'MIN_STAGE_SESSIONS', 'MIN_PAGE_SESSIONS',
    'FUNNEL_CHANGE_PCT', 'PAGE_CHANGE_PCT', 'INCOMPLETE_RATIO', 'MAX_PAGE_ROWS',
    'CLARITY_MIN_SESSIONS', 'CLARITY_MAX_CALLS_PER_DAY', 'MAX_STORED_PAGES',
    'CLARITY_STORE_MIN_SESSIONS', 'MAX_STORED_CLARITY', 'CLARITY_MIN_METRIC_SESSIONS'];
  for (var i = 0; i < numeric.length; i++) {
    var n = Number(cfg[numeric[i]]);
    if (!isFinite(n) || n < 0) throw new Error('Script Property ' + numeric[i] + ' must be a number.');
    cfg[numeric[i]] = n;
  }
  if (cfg.WINDOW_HOURS < 1) throw new Error('WINDOW_HOURS must be at least 1.');
  cfg.WATCH = (cfg.WATCH_PATHS || '').split(',').map(function (s) { return s.trim(); })
    .filter(function (s) { return s; });
  return cfg;
}

/* ========================================================================== */
/* TIME WINDOWS                                                               */
/* ========================================================================== */

function tzOffsetMs_(ms, tz) {
  var z = Utilities.formatDate(new Date(ms), tz, 'Z'); // e.g. +0530
  var sign = z.charAt(0) === '-' ? -1 : 1;
  return sign * (Number(z.substr(1, 2)) * 60 + Number(z.substr(3, 2))) * 60000;
}

/** Floors a timestamp to the start of its hour in the given time zone. */
function floorHour_(ms, tz) {
  var off = tzOffsetMs_(ms, tz);
  return Math.floor((ms + off) / HOUR_MS) * HOUR_MS - off;
}

/**
 * Returns {startMs, endMs} or null when this window was already reported.
 * Windows are stitched end-to-start so trigger jitter never leaves a gap or
 * an overlap between consecutive reports.
 */
function computeWindow_(nowMs, cfg, lastEndMs) {
  var width = cfg.WINDOW_HOURS * HOUR_MS;
  var endMs = floorHour_(nowMs - cfg.LAG_HOURS * HOUR_MS, cfg.GA4_TIMEZONE);
  var startMs = endMs - width;
  if (lastEndMs) {
    if (endMs <= lastEndMs) return null;
    if (endMs - lastEndMs <= 2 * width) startMs = lastEndMs;
  }
  return { startMs: startMs, endMs: endMs };
}

function shiftWindow_(win, hoursBack) {
  return { startMs: win.startMs - hoursBack * HOUR_MS, endMs: win.endMs - hoursBack * HOUR_MS };
}

function hourList_(win, tz) {
  var out = [];
  for (var t = win.startMs; t < win.endMs; t += HOUR_MS) {
    out.push(Utilities.formatDate(new Date(t), tz, 'yyyyMMddHH'));
  }
  return out;
}

/* ========================================================================== */
/* GA4                                                                        */
/* ========================================================================== */

function ga4Report_(cfg, win, dimensions, events, limit, extraFilters) {
  var tz = cfg.GA4_TIMEZONE;
  var request = {
    dateRanges: [{
      startDate: Utilities.formatDate(new Date(win.startMs), tz, 'yyyy-MM-dd'),
      endDate: Utilities.formatDate(new Date(win.endMs - 1), tz, 'yyyy-MM-dd')
    }],
    dimensions: dimensions.map(function (d) { return { name: d }; }),
    metrics: [{ name: 'sessions' }],
    dimensionFilter: {
      andGroup: {
        expressions: [
          { filter: { fieldName: 'dateHour', inListFilter: { values: hourList_(win, tz) } } },
          { filter: { fieldName: 'eventName', inListFilter: { values: events } } }
        ].concat(extraFilters || [])
      }
    },
    orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    limit: limit
  };
  return ga4Run_(cfg, request);
}

/** Runs a GA4 report with retries and returns its rows. */
function ga4Run_(cfg, request) {
  var lastErr = null;
  for (var attempt = 1; attempt <= 3; attempt++) {
    try {
      var res = AnalyticsData.Properties.runReport(request, 'properties/' + cfg.GA4_PROPERTY_ID);
      return (res && res.rows) || [];
    } catch (e) {
      lastErr = e;
      var m = String(e && e.message || e);
      // Permission and bad-request errors will not fix themselves: fail fast.
      if (/permission|PERMISSION_DENIED|INVALID_ARGUMENT|not found|is not defined/i.test(m)) break;
      Utilities.sleep(2000 * attempt);
    }
  }
  throw new Error('GA4 request failed: ' + String(lastErr && lastErr.message || lastErr));
}

/** -> { sessions, transactions, revenue } for the whole window, all traffic. */
function fetchTotals_(cfg, win) {
  var tz = cfg.GA4_TIMEZONE;
  var rows = ga4Run_(cfg, {
    dateRanges: [{
      startDate: Utilities.formatDate(new Date(win.startMs), tz, 'yyyy-MM-dd'),
      endDate: Utilities.formatDate(new Date(win.endMs - 1), tz, 'yyyy-MM-dd')
    }],
    metrics: [{ name: 'sessions' }, { name: 'transactions' }, { name: 'purchaseRevenue' }],
    dimensionFilter: {
      filter: { fieldName: 'dateHour', inListFilter: { values: hourList_(win, tz) } }
    }
  });
  var m = rows.length ? rows[0].metricValues : [];
  return {
    sessions: Number((m[0] || {}).value || 0),
    transactions: Number((m[1] || {}).value || 0),
    revenue: Number((m[2] || {}).value || 0)
  };
}

/** -> { device: { eventName: sessions } } */
function fetchFunnel_(cfg, win) {
  var events = [cfg.EVENT_PAGE_VIEW, cfg.EVENT_VIEW_ITEM, cfg.EVENT_ADD_TO_CART,
    cfg.EVENT_BEGIN_CHECKOUT, cfg.EVENT_ADD_SHIPPING_INFO, cfg.EVENT_ADD_PAYMENT_INFO,
    cfg.EVENT_PURCHASE];
  var rows = ga4Report_(cfg, win, ['deviceCategory', 'eventName'], events, 1000);
  var out = {};
  rows.forEach(function (r) {
    var device = r.dimensionValues[0].value || '(not set)';
    var ev = r.dimensionValues[1].value;
    if (!out[device]) out[device] = {};
    out[device][ev] = (out[device][ev] || 0) + Number(r.metricValues[0].value || 0);
  });
  return out;
}

/** -> { 'path|device': { path, device, views, atc } } */
function fetchPages_(cfg, win) {
  var events = [cfg.EVENT_PAGE_VIEW, cfg.EVENT_ADD_TO_CART];
  var rows = ga4Report_(cfg, win, ['pagePath', 'deviceCategory', 'eventName'], events, 10000);
  var out = {};
  rows.forEach(function (r) {
    var path = r.dimensionValues[0].value || '(not set)';
    var device = r.dimensionValues[1].value || '(not set)';
    var ev = r.dimensionValues[2].value;
    var key = path + '|' + device;
    if (!out[key]) out[key] = { path: path, device: device, views: 0, atc: 0 };
    var n = Number(r.metricValues[0].value || 0);
    if (ev === cfg.EVENT_PAGE_VIEW) out[key].views += n;
    else if (ev === cfg.EVENT_ADD_TO_CART) out[key].atc += n;
  });
  return out;
}

/* ========================================================================== */
/* DASHBOARD BREAKDOWNS (stored in Supabase, not posted to Slack)             */
/* ========================================================================== */

var TRAFFIC_DIMENSIONS = {
  source_medium: 'sessionSourceMedium',
  campaign: 'sessionCampaignName',
  landing_page: 'landingPage',
  region: 'region',
  visitor_type: 'newVsReturning'
};
var TRAFFIC_MAX_ROWS = 200;      // per dimension, busiest first
var COLLECTION_TOP_PRODUCTS = 10;

function strFilter_(field, matchType, value) {
  return { filter: { fieldName: field, stringFilter: { matchType: matchType, value: value } } };
}

/** -> { value: { page_view, add_to_cart, begin_checkout, purchase } } in sessions */
function fetchBreakdown_(cfg, win, dimension) {
  var events = [cfg.EVENT_PAGE_VIEW, cfg.EVENT_ADD_TO_CART, cfg.EVENT_BEGIN_CHECKOUT, cfg.EVENT_PURCHASE];
  var rows = ga4Report_(cfg, win, [dimension, 'eventName'], events, 5000);
  var out = {};
  rows.forEach(function (r) {
    var v = r.dimensionValues[0].value || '(not set)';
    var ev = r.dimensionValues[1].value;
    if (!out[v]) out[v] = {};
    out[v][ev] = (out[v][ev] || 0) + Number(r.metricValues[0].value || 0);
  });
  return out;
}

/** Turns today's and yesterday's breakdowns into stored rows, busiest first. */
function trafficRows_(cfg, key, now, yest) {
  var e = cfg;
  var rows = Object.keys(now).map(function (v) {
    var n = now[v];
    var y = yest ? (yest[v] || {}) : null;
    return {
      dimension: key, value: String(v).slice(0, 300),
      sessions: n[e.EVENT_PAGE_VIEW] || 0, add_to_cart: n[e.EVENT_ADD_TO_CART] || 0,
      checkout: n[e.EVENT_BEGIN_CHECKOUT] || 0, purchase: n[e.EVENT_PURCHASE] || 0,
      y_sessions: y ? (y[e.EVENT_PAGE_VIEW] || 0) : null,
      y_add_to_cart: y ? (y[e.EVENT_ADD_TO_CART] || 0) : null,
      y_checkout: y ? (y[e.EVENT_BEGIN_CHECKOUT] || 0) : null,
      y_purchase: y ? (y[e.EVENT_PURCHASE] || 0) : null
    };
  }).filter(function (r) { return r.sessions > 0; });
  rows.sort(function (a, b) { return b.sessions - a.sessions; });
  return rows.slice(0, TRAFFIC_MAX_ROWS);
}

/** '/collections/cotton-trousers/size-m?page=2' or a full referrer URL -> '/collections/cotton-trousers' */
function collectionOf_(s) {
  var m = String(s || '').replace(/^https?:\/\/[^\/]+/i, '').match(/^\/collections\/[^\/?#]+/i);
  return m ? m[0].toLowerCase() : null;
}
function productOf_(s) {
  var m = String(s || '').match(/\/products\/[^\/?#]+/i);
  return m ? m[0].toLowerCase() : null;
}

/** -> { collection: { views, clicks, products: { '/products/x': sessions } } } */
function fetchCollections_(cfg, win) {
  var pv = [cfg.EVENT_PAGE_VIEW];
  var out = {};
  function get(c) { return out[c] || (out[c] = { views: 0, clicks: 0, products: {} }); }

  // Sessions that viewed each collection (not product pages nested under it).
  ga4Report_(cfg, win, ['pagePath'], pv, 5000, [strFilter_('pagePath', 'BEGINS_WITH', '/collections/')])
    .forEach(function (r) {
      var path = r.dimensionValues[0].value;
      var c = collectionOf_(path);
      if (c && path.indexOf('/products/') === -1) get(c).views += Number(r.metricValues[0].value || 0);
    });

  var fromCollection = [strFilter_('pagePath', 'CONTAINS', '/products/'),
    strFilter_('pageReferrer', 'CONTAINS', '/collections/')];
  // Sessions that went from each collection to any product page.
  ga4Report_(cfg, win, ['pageReferrer'], pv, 5000, fromCollection).forEach(function (r) {
    var c = collectionOf_(r.dimensionValues[0].value);
    if (c) get(c).clicks += Number(r.metricValues[0].value || 0);
  });
  // Which products those sessions opened.
  ga4Report_(cfg, win, ['pageReferrer', 'pagePath'], pv, 10000, fromCollection).forEach(function (r) {
    var c = collectionOf_(r.dimensionValues[0].value);
    var p = productOf_(r.dimensionValues[1].value);
    if (!c || !p) return;
    var prods = get(c).products;
    prods[p] = (prods[p] || 0) + Number(r.metricValues[0].value || 0);
  });
  return out;
}

function collectionRows_(now, yest) {
  return Object.keys(now).map(function (c) {
    var n = now[c];
    var y = yest ? (yest[c] || { views: 0, clicks: 0 }) : null;
    var top = Object.keys(n.products).map(function (p) { return { product: p, clicks: n.products[p] }; })
      .sort(function (a, b) { return b.clicks - a.clicks; }).slice(0, COLLECTION_TOP_PRODUCTS);
    return {
      collection: c, views: n.views, product_clicks: n.clicks,
      y_views: y ? y.views : null, y_product_clicks: y ? y.clicks : null, top_products: top
    };
  }).filter(function (r) { return r.views > 0; })
    .sort(function (a, b) { return b.views - a.views; }).slice(0, 300);
}

/** '/collections/kurtas?x' -> 'Collection'. Groups landing pages so templates can be compared. */
function landingTemplate_(path) {
  var p = String(path || '').split('?')[0].toLowerCase();
  if (p === '(not set)') return '(not set)';
  if (p === '' || p === '/') return 'Home';
  if (p.indexOf('/products/') !== -1) return 'Product page';
  if (/^\/collections(\/|$)/.test(p)) return 'Collection';
  if (/^\/pages\//.test(p)) return 'Campaign or content page';
  if (/^\/search/.test(p)) return 'Search';
  if (/^\/cart/.test(p)) return 'Cart';
  if (/^\/blogs\//.test(p)) return 'Blog';
  if (/^\/(account|apps)\//.test(p)) return 'Account or app page';
  return 'Other';
}

/** Sums a landing page breakdown into landing templates. */
function byTemplate_(breakdown) {
  var out = {};
  Object.keys(breakdown).forEach(function (path) {
    var tpl = landingTemplate_(path);
    var t = out[tpl] || (out[tpl] = {});
    var ev = breakdown[path];
    for (var e in ev) t[e] = (t[e] || 0) + ev[e];
  });
  return out;
}

/* ---- Cart removals ---- */

var REMOVAL_MAX_PAGES = 300;

/**
 * -> { device: { d: { add, remove } }, page: { path: { add, remove } } } in sessions.
 * Two reports, so a session that added on two pages is still one session per device.
 * GA4 has no item-level removal metric, so pages are where the removal happened.
 */
function fetchRemovals_(cfg, win) {
  var events = [cfg.EVENT_ADD_TO_CART, cfg.EVENT_REMOVE_FROM_CART];
  var out = { device: {}, page: {} };
  function add(map, key, ev, n) {
    var m = map[key] || (map[key] = { add: 0, remove: 0 });
    if (ev === cfg.EVENT_REMOVE_FROM_CART) m.remove += n; else m.add += n;
  }
  ga4Report_(cfg, win, ['deviceCategory', 'eventName'], events, 1000).forEach(function (r) {
    var n = Number(r.metricValues[0].value || 0);
    add(out.device, r.dimensionValues[0].value || '(not set)', r.dimensionValues[1].value, n);
    add(out.device, 'all devices', r.dimensionValues[1].value, n);
  });
  ga4Report_(cfg, win, ['pagePath', 'eventName'], events, 10000).forEach(function (r) {
    var path = String(r.dimensionValues[0].value || '(not set)').split('?')[0].toLowerCase();
    add(out.page, path, r.dimensionValues[1].value, Number(r.metricValues[0].value || 0));
  });
  return out;
}

function removalRows_(now, yest) {
  var rows = [];
  ['device', 'page'].forEach(function (scope) {
    var list = Object.keys(now[scope]).map(function (v) {
      var n = now[scope][v];
      var y = yest ? (yest[scope][v] || { add: 0, remove: 0 }) : null;
      return {
        scope: scope, value: String(v).slice(0, 300), add_sessions: n.add, remove_sessions: n.remove,
        y_add_sessions: y ? y.add : null, y_remove_sessions: y ? y.remove : null
      };
    }).filter(function (r) { return r.add_sessions > 0 || r.remove_sessions > 0; });
    list.sort(function (a, b) { return b.remove_sessions - a.remove_sessions || b.add_sessions - a.add_sessions; });
    rows = rows.concat(scope === 'page' ? list.slice(0, REMOVAL_MAX_PAGES) : list);
  });
  return rows;
}

/* ---- On-site search ---- */

var SEARCH_MAX_TERMS = 200;

/** '+cottn%20Pant ' -> 'cottn pant'; emails and long numbers removed. */
function searchTerm_(raw) {
  var s = String(raw || '').replace(/\+/g, ' ');
  try { s = decodeURIComponent(s); } catch (e) { /* keep as is */ }
  s = s.toLowerCase().replace(/\s+/g, ' ').trim()
    .replace(/\S+@\S+/g, '[email]').replace(/\d{6,}/g, '#');
  return s && s !== '(not set)' ? s.slice(0, 100) : '';
}
function queryParam_(url, name) {
  var m = String(url || '').match(new RegExp('[?&]' + name + '=([^&#]*)'));
  return m ? m[1] : '';
}

/**
 * -> { term: { searches, clicks, atc } } in sessions.
 *   searches  sessions with a search event for the term (GA4 search_term)
 *   clicks    sessions that opened a product from its results: predictive search links
 *             carry the term as _psq=; full results pages are the referrer (/search?q=)
 *   atc       sessions that added to cart on a product reached that way
 * A session that opened two results counts twice in clicks; small at this volume.
 */
function fetchSearches_(cfg, win) {
  var out = {};
  function get(t) { return out[t] || (out[t] = { searches: 0, clicks: 0, atc: 0 }); }
  function tally(term, ev, n) {
    if (!term) return;
    if (ev === cfg.EVENT_ADD_TO_CART) get(term).atc += n; else get(term).clicks += n;
  }
  var pvAtc = [cfg.EVENT_PAGE_VIEW, cfg.EVENT_ADD_TO_CART];

  ga4Report_(cfg, win, ['searchTerm'], [cfg.EVENT_SEARCH], 5000).forEach(function (r) {
    var t = searchTerm_(r.dimensionValues[0].value);
    if (t) get(t).searches += Number(r.metricValues[0].value || 0);
  });
  ga4Report_(cfg, win, ['pagePathPlusQueryString', 'eventName'], pvAtc, 10000,
    [strFilter_('pagePathPlusQueryString', 'CONTAINS', '_psq=')]).forEach(function (r) {
    tally(searchTerm_(queryParam_(r.dimensionValues[0].value, '_psq')), r.dimensionValues[1].value,
      Number(r.metricValues[0].value || 0));
  });
  ga4Report_(cfg, win, ['pageReferrer', 'pagePathPlusQueryString', 'eventName'], pvAtc, 10000,
    [strFilter_('pageReferrer', 'CONTAINS', '/search?'), strFilter_('pagePath', 'CONTAINS', '/products/')])
    .forEach(function (r) {
      if (queryParam_(r.dimensionValues[1].value, '_psq')) return; // counted above
      tally(searchTerm_(queryParam_(r.dimensionValues[0].value, 'q')), r.dimensionValues[2].value,
        Number(r.metricValues[0].value || 0));
    });
  return out;
}

function searchRows_(now, yest) {
  return Object.keys(now).map(function (t) {
    var n = now[t];
    var y = yest ? (yest[t] || { searches: 0, clicks: 0, atc: 0 }) : null;
    return {
      term: t, searches: n.searches, product_clicks: n.clicks, add_to_cart: n.atc,
      y_searches: y ? y.searches : null, y_product_clicks: y ? y.clicks : null, y_add_to_cart: y ? y.atc : null
    };
  }).sort(function (a, b) {
    return (b.searches + b.product_clicks) - (a.searches + a.product_clicks);
  }).slice(0, SEARCH_MAX_TERMS);
}

/** Today's and yesterday's breakdowns for the dashboard. Never breaks the Slack report. */
function fetchDashboardExtras_(cfg, win, yWin) {
  var out = { traffic: [], collections: [], removals: [], searches: [] };
  try {
    var rNow = fetchRemovals_(cfg, win);
    var rYest = fetchRemovals_(cfg, yWin);
    out.removals = removalRows_(rNow, Object.keys(rYest.device).length ? rYest : null);
  } catch (e3) {
    console.error('Removal breakdown failed (report continues): ' + e3);
  }
  try {
    var sNow = fetchSearches_(cfg, win);
    var sYest = fetchSearches_(cfg, yWin);
    out.searches = searchRows_(sNow, Object.keys(sYest).length ? sYest : null);
  } catch (e4) {
    console.error('Search breakdown failed (report continues): ' + e4);
  }
  try {
    for (var key in TRAFFIC_DIMENSIONS) {
      var now = fetchBreakdown_(cfg, win, TRAFFIC_DIMENSIONS[key]);
      var yest = fetchBreakdown_(cfg, yWin, TRAFFIC_DIMENSIONS[key]);
      out.traffic = out.traffic.concat(trafficRows_(cfg, key, now, Object.keys(yest).length ? yest : null));
      if (key === 'landing_page') {
        // From the full breakdown, before trafficRows_ keeps only the busiest pages.
        out.traffic = out.traffic.concat(trafficRows_(cfg, 'landing_template', byTemplate_(now),
          Object.keys(yest).length ? byTemplate_(yest) : null));
      }
    }
  } catch (e) {
    console.error('Traffic breakdown failed (report continues): ' + e);
  }
  try {
    var cNow = fetchCollections_(cfg, win);
    var cYest = fetchCollections_(cfg, yWin);
    out.collections = collectionRows_(cNow, Object.keys(cYest).length ? cYest : null);
  } catch (e2) {
    console.error('Collection breakdown failed (report continues): ' + e2);
  }
  return out;
}

/**
 * Headers for Supabase's REST API. A schema other than public (e.g. dropoff in a shared
 * project) is chosen per request: Accept-Profile for reads, Content-Profile for writes.
 * Never log these: they carry the secret key.
 */
function supabaseHeaders_(cfg) {
  var h = { apikey: cfg.SUPABASE_SECRET_KEY };
  // Legacy JWT keys (eyJ...) only act as service_role when also sent as a bearer token;
  // new sb_secret_ keys must not be sent that way.
  if (/^eyJ/.test(cfg.SUPABASE_SECRET_KEY)) h.Authorization = 'Bearer ' + cfg.SUPABASE_SECRET_KEY;
  if (cfg.SUPABASE_SCHEMA && cfg.SUPABASE_SCHEMA !== 'public') {
    h['Accept-Profile'] = cfg.SUPABASE_SCHEMA;
    h['Content-Profile'] = cfg.SUPABASE_SCHEMA;
  }
  return h;
}

/** Watch list kept on the dashboard; merged with the WATCH_PATHS property. */
function loadWatchItems_(cfg) {
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_SECRET_KEY) return [];
  try {
    var res = UrlFetchApp.fetch(cfg.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/watch_items?select=path', {
      headers: supabaseHeaders_(cfg), muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      console.error('Could not read the dashboard watch list (HTTP ' + res.getResponseCode() + ').');
      return [];
    }
    return JSON.parse(res.getContentText()).map(function (r) { return String(r.path); })
      .filter(function (p) { return p; });
  } catch (e) {
    console.error('Could not read the dashboard watch list: ' + e);
    return [];
  }
}

/** Sale periods kept on the dashboard -> [{ name, startMs, endMs }]. */
function loadCampaigns_(cfg) {
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_SECRET_KEY) return [];
  try {
    var res = UrlFetchApp.fetch(cfg.SUPABASE_URL.replace(/\/+$/, '') +
      '/rest/v1/campaigns?select=name,starts_at,ends_at&order=starts_at.desc&limit=200', {
      headers: supabaseHeaders_(cfg), muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) {
      console.error('Could not read the dashboard campaigns (HTTP ' + res.getResponseCode() + ').');
      return [];
    }
    return JSON.parse(res.getContentText()).map(function (c) {
      return { name: String(c.name), startMs: new Date(c.starts_at).getTime(), endMs: new Date(c.ends_at).getTime() };
    }).filter(function (c) { return isFinite(c.startMs) && isFinite(c.endMs); });
  } catch (e) {
    console.error('Could not read the dashboard campaigns: ' + e);
    return [];
  }
}

/** Names of campaigns overlapping a window, joined, or '' when none. */
function campaignsIn_(campaigns, win) {
  return campaigns.filter(function (c) { return c.startMs < win.endMs && c.endMs > win.startMs; })
    .map(function (c) { return c.name; }).sort().join(', ');
}

/**
 * Which baseline slots [yesterday, last week] to leave out of the "usual" average: a slot
 * inside a sale the current window is not part of. Its traffic and rates are the sale's,
 * so normal days would look broken (or "GA4 not finished"). Kept when it would leave no
 * baseline at all. Slots outside a sale are always kept, so a sale still shows as up.
 */
function baselineExclusions_(cfg, win) {
  var campaigns = cfg.CAMPAIGNS || [];
  if (!campaigns.length) return [false, false];
  var now = campaignsIn_(campaigns, win);
  var out = [24, 168].map(function (h) {
    var then = campaignsIn_(campaigns, shiftWindow_(win, h));
    return then !== '' && then !== now;
  });
  return out[0] && out[1] ? [false, false] : out;
}

/**
 * Slack note when this window and its baseline slots (yesterday, last week) fall in
 * different sale periods, so a sale-driven swing is not read as a site problem.
 */
function campaignNote_(cfg, win) {
  var campaigns = cfg.CAMPAIGNS || [];
  if (!campaigns.length) return '';
  var now = campaignsIn_(campaigns, win);
  var y = campaignsIn_(campaigns, shiftWindow_(win, 24));
  var w = campaignsIn_(campaigns, shiftWindow_(win, 168));
  if (now === y && now === w) return '';
  var parts = [];
  parts.push(now ? 'this window is during *' + now + '*' : 'this window is outside any sale');
  if (y !== now) parts.push(y ? 'yesterday\'s slot was during *' + y + '*' : 'yesterday\'s slot was not in a sale');
  if (w !== now) parts.push(w ? 'last week\'s slot was during *' + w + '*' : 'last week\'s slot was not in a sale');
  var ex = baselineExclusions_(cfg, win);
  var left = [];
  if (ex[0]) left.push('yesterday\'s');
  if (ex[1]) left.push('last week\'s');
  return ':calendar: Sale period changed: ' + parts.join('; ') + '. ' + (left.length
    ? 'The usual leaves out ' + left.join(' and ') + ' slot, so the sale does not distort it.'
    : 'Changes against the usual partly come from the sale itself.');
}

/* ========================================================================== */
/* ANALYSIS                                                                   */
/* ========================================================================== */

function stageList_(cfg) {
  return [
    { key: cfg.EVENT_PAGE_VIEW, label: 'Visits' },
    { key: cfg.EVENT_VIEW_ITEM, label: 'Product views' },
    { key: cfg.EVENT_ADD_TO_CART, label: 'Add to cart' },
    { key: cfg.EVENT_BEGIN_CHECKOUT, label: 'Checkout' },
    { key: cfg.EVENT_ADD_SHIPPING_INFO, label: 'Shipping' },
    { key: cfg.EVENT_ADD_PAYMENT_INFO, label: 'Payment' },
    { key: cfg.EVENT_PURCHASE, label: 'Purchase' }
  ];
}

function sumDevices_(funnel) {
  var total = {};
  for (var d in funnel) for (var e in funnel[d]) total[e] = (total[e] || 0) + funnel[d][e];
  return total;
}

function analyzeFunnel_(cfg, current, baselines, exclude) {
  var stages = stageList_(cfg);
  var pv = cfg.EVENT_PAGE_VIEW;

  var usable = baselines.filter(function (b, i) { return !(exclude && exclude[i]) && (sumDevices_(b)[pv] || 0) > 0; });
  var nBase = usable.length;
  var curTotal = sumDevices_(current)[pv] || 0;
  var baseTotal = 0;
  usable.forEach(function (b) { baseTotal += sumDevices_(b)[pv] || 0; });
  var baseAvgTotal = nBase ? baseTotal / nBase : 0;

  var noData = curTotal === 0;
  var incomplete = !noData && nBase > 0 && curTotal < cfg.INCOMPLETE_RATIO * baseAvgTotal;

  // Device order: biggest first, then an "all devices" line on top.
  var deviceNames = {};
  var d;
  for (d in current) deviceNames[d] = true;
  usable.forEach(function (b) { for (var x in b) deviceNames[x] = true; });
  var devices = Object.keys(deviceNames).sort(function (a, b) {
    return ((current[b] || {})[pv] || 0) - ((current[a] || {})[pv] || 0);
  });

  // Yesterday's same slot on its own (the dashboard compares against it), besides the
  // yesterday + last week average that drives the Slack flags.
  var yesterday = baselines[0] || {};
  var hasYesterday = (sumDevices_(yesterday)[pv] || 0) > 0;

  function build(name, cur, bases, yd) {
    var line = { device: name, steps: [], flags: 0 };
    for (var i = 0; i < stages.length; i++) {
      var s = stages[i];
      var count = cur[s.key] || 0;
      var baseCount = 0;
      bases.forEach(function (b) { baseCount += b[s.key] || 0; });
      var step = { label: s.label, count: count, baseAvg: nBase ? baseCount / nBase : null,
        rate: null, baseRate: null, change: null, flag: '',
        yCount: hasYesterday ? (yd[s.key] || 0) : null, yRate: null };
      if (i > 0) {
        var prev = stages[i - 1].key;
        if (hasYesterday && (yd[prev] || 0) > 0) step.yRate = (yd[s.key] || 0) / yd[prev];
        var denom = cur[prev] || 0;
        var baseDenom = 0;
        bases.forEach(function (b) { baseDenom += b[prev] || 0; });
        if (denom > 0) step.rate = count / denom;
        if (baseDenom > 0) step.baseRate = baseCount / baseDenom;
        var enough = denom >= cfg.MIN_STAGE_SESSIONS && nBase > 0 &&
          (baseDenom / nBase) >= cfg.MIN_STAGE_SESSIONS;
        if (enough && step.rate !== null && step.baseRate !== null && step.baseRate > 0) {
          step.change = (step.rate - step.baseRate) / step.baseRate;
          if (!incomplete) {
            if (step.change <= -cfg.FUNNEL_CHANGE_PCT / 100) { step.flag = 'down'; line.flags++; }
            else if (step.change >= cfg.FUNNEL_CHANGE_PCT / 100) step.flag = 'up';
          }
        }
      }
      line.steps.push(step);
    }
    return line;
  }

  var lines = [build('all devices', sumDevices_(current), usable.map(sumDevices_), sumDevices_(yesterday))];
  devices.forEach(function (name) {
    lines.push(build(name, current[name] || {}, usable.map(function (b) { return b[name] || {}; }),
      yesterday[name] || {}));
  });

  return { lines: lines, nBase: nBase, noData: noData, incomplete: incomplete,
    curTotal: curTotal, baseAvgTotal: baseAvgTotal,
    yesterdayTotal: hasYesterday ? sumDevices_(yesterday)[pv] : null };
}

function analyzePages_(cfg, current, baselines, incomplete, exclude) {
  var averaged = baselines.filter(function (b, i) { return !(exclude && exclude[i]); });
  var nBase = averaged.filter(function (b) { return Object.keys(b).length > 0; }).length;
  var all = [];
  var worse = [];
  var better = [];
  var watch = [];

  function baseFor(key) {
    var v = 0, a = 0;
    averaged.forEach(function (b) { if (b[key]) { v += b[key].views; a += b[key].atc; } });
    return { views: v, atc: a };
  }

  var yesterday = baselines[0] || {};
  var hasYesterday = Object.keys(yesterday).length > 0;

  function describe(row, key) {
    var base = baseFor(key);
    var y = yesterday[key] || { views: 0, atc: 0 };
    var item = {
      path: row.path, device: row.device, views: row.views, atc: row.atc,
      yViews: hasYesterday ? y.views : null, yAtc: hasYesterday ? y.atc : null,
      rate: row.views > 0 ? row.atc / row.views : null,
      baseViewsAvg: nBase ? base.views / nBase : 0,
      baseRate: base.views > 0 ? base.atc / base.views : null,
      change: null, impact: 0, isProduct: false, isWatched: false, flag: ''
    };
    if (item.rate !== null && item.baseRate !== null && item.baseRate > 0) {
      item.change = (item.rate - item.baseRate) / item.baseRate;
      item.impact = Math.abs(item.baseRate - item.rate) * item.views; // carts gained or lost
    }
    return item;
  }

  var key;
  for (key in current) {
    var row = current[key];
    var isWatched = cfg.WATCH.some(function (w) { return row.path.indexOf(w) !== -1; });
    var isProduct = row.path.indexOf(cfg.PRODUCT_PATH_FRAGMENT) !== -1;
    if (!isWatched && !isProduct) continue;
    var item = describe(row, key);
    item.isProduct = isProduct;
    item.isWatched = isWatched;
    all.push(item);
    if (isWatched) watch.push(item);
    if (!isProduct || incomplete || item.change === null) continue;
    if (item.views < cfg.MIN_PAGE_SESSIONS || item.baseViewsAvg < cfg.MIN_PAGE_SESSIONS) continue;
    if (item.change <= -cfg.PAGE_CHANGE_PCT / 100) { item.flag = 'down'; worse.push(item); }
    else if (item.change >= cfg.PAGE_CHANGE_PCT / 100) { item.flag = 'up'; better.push(item); }
  }

  // Watched pages that had traffic before but none now are worth showing too.
  if (cfg.WATCH.length) {
    var seen = {};
    watch.forEach(function (w) { seen[w.path + '|' + w.device] = true; });
    baselines.forEach(function (b) {
      for (var k in b) {
        if (seen[k]) continue;
        var r = b[k];
        if (!cfg.WATCH.some(function (w) { return r.path.indexOf(w) !== -1; })) continue;
        seen[k] = true;
        var gone = describe({ path: r.path, device: r.device, views: 0, atc: 0 }, k);
        gone.isWatched = true;
        gone.isProduct = r.path.indexOf(cfg.PRODUCT_PATH_FRAGMENT) !== -1;
        watch.push(gone);
        all.push(gone);
      }
    });
  }

  var byImpact = function (a, b) { return b.impact - a.impact; };
  worse.sort(byImpact);
  better.sort(byImpact);
  watch.sort(function (a, b) { return (b.views + b.baseViewsAvg) - (a.views + a.baseViewsAvg); });
  return {
    worse: worse.slice(0, cfg.MAX_PAGE_ROWS),
    better: better.slice(0, Math.max(1, Math.floor(cfg.MAX_PAGE_ROWS / 2))),
    watch: watch.slice(0, 12),
    worseTotal: worse.length,
    betterTotal: better.length,
    all: all
  };
}

/* ========================================================================== */
/* MICROSOFT CLARITY (one call per run, rolling 24 hours)                     */
/* ========================================================================== */

/**
 * Each run asks Clarity for one dimension set. Consecutive calls cover almost
 * the same 24 hours, so rotating the breakdown gives a fuller picture for the
 * same 10-a-day quota. Set CLARITY_FIXED_SET to pin one set.
 */
var CLARITY_SETS = {
  pages: { dims: ['URL', 'Device'], label: 'by page' },
  traffic: { dims: ['Source', 'Medium', 'Device'], label: 'by traffic source' },
  tech: { dims: ['Browser', 'OS', 'Device'], label: 'by browser and OS' },
  campaign: { dims: ['Channel', 'Campaign', 'Device'], label: 'by campaign' }
};
// One entry per 3-hour slot of the day in GA4_TIMEZONE (00-03, 03-06, ...). Pages run
// only twice: ad query strings split each page into many 1-session rows, so a URL call
// covers a small share of traffic before hitting the 1,000-row cap.
var CLARITY_SCHEDULE = ['pages', 'traffic', 'tech', 'campaign', 'pages', 'traffic', 'tech', 'campaign'];
var CLARITY_DIM_COLUMNS = {
  URL: 'page', Device: 'device', Browser: 'browser', OS: 'os',
  Source: 'source', Medium: 'medium', Channel: 'channel', Campaign: 'campaign'
};
// Frustration metrics: rows carry sessionsCount and sessionsWithMetricPercentage.
var CLARITY_PCT_METRICS = {
  rageclickcount: 'rage', deadclickcount: 'dead', quickbackclick: 'quickback',
  scripterrorcount: 'script', errorclickcount: 'errorclick', excessivescroll: 'excessive'
};
var CLARITY_ROW_CAP = 1000;

function pick_(obj, regex) {
  for (var k in obj) if (regex.test(k)) return obj[k];
  return null;
}

/**
 * Clarity counts its 10 calls over a rolling 24 hours, not per calendar day (a 13:32
 * call on 28 Nov 2026 got 429 after ten calls since 19:43 the evening before), so
 * keep the timestamps of recent calls and stay under the cap.
 */
function claimClarityCall_(cfg) {
  var props = PropertiesService.getScriptProperties();
  var now = Date.now();
  var recent = String(props.getProperty('STATE_CLARITY_CALLS') || '').split(',')
    .map(Number).filter(function (t) { return t > 0 && t > now - 24 * HOUR_MS; });
  if (recent.length >= cfg.CLARITY_MAX_CALLS_PER_DAY) return false;
  recent.push(now);
  props.setProperty('STATE_CLARITY_CALLS', recent.join(','));
  return true;
}

/** -> { name, dims, label } for this run. */
function claritySetFor_(cfg, nowMs) {
  var name = cfg.CLARITY_FIXED_SET;
  if (!CLARITY_SETS[name]) {
    var hour = Number(Utilities.formatDate(new Date(nowMs), cfg.GA4_TIMEZONE, 'HH'));
    name = CLARITY_SCHEDULE[Math.floor(hour / 3) % CLARITY_SCHEDULE.length];
  }
  return { name: name, dims: CLARITY_SETS[name].dims, label: CLARITY_SETS[name].label };
}

function callClarity_(cfg, dims) {
  var url = CLARITY_ENDPOINT + '?numOfDays=1' + dims.map(function (d, i) {
    return '&dimension' + (i + 1) + '=' + encodeURIComponent(d);
  }).join('');
  var res = UrlFetchApp.fetch(url, {
    method: 'get',
    headers: { Authorization: 'Bearer ' + cfg.CLARITY_API_TOKEN, 'Content-Type': 'application/json' },
    muteHttpExceptions: true
  });
  return { code: res.getResponseCode(), body: res.getContentText() };
}

function fetchClarity_(cfg, nowMs) {
  var set = claritySetFor_(cfg, nowMs);
  var base = { status: 'skipped', set: set.name, label: set.label, rows: [], meta: null, note: '' };
  function out(status, note) { base.status = status; base.note = note; return base; }

  if (!cfg.CLARITY_API_TOKEN) return out('skipped', 'No CLARITY_API_TOKEN set.');
  if (!claimClarityCall_(cfg)) return out('skipped', 'Clarity call budget used up (' + cfg.CLARITY_MAX_CALLS_PER_DAY + ' calls in the last 24 hours).');
  var res = callClarity_(cfg, set.dims); // no retry on purpose: every call costs daily quota
  if (res.code === 429) return out('error', 'Clarity daily limit reached (429).');
  if (res.code === 401 || res.code === 403) {
    return out('error', 'Clarity token rejected (' + res.code + '). Generate a new token.');
  }
  if (res.code !== 200) return out('error', 'Clarity returned HTTP ' + res.code + '.');

  var data;
  try { data = JSON.parse(res.body); } catch (e) {
    return out('error', 'Clarity sent a response that is not JSON.');
  }
  var parsed = parseClarity_(data, set, cfg.CLARITY_MIN_METRIC_SESSIONS);
  base.rows = parsed.segments;
  base.meta = parsed.meta;
  if (!base.rows.length) return out('empty', 'Clarity returned no rows, or the response format changed. Run testClarity().');
  return out('ok', '');
}

/** Drops the query string and the saadaa.in host so ad-click variants of a page merge. */
function normalizeUrl_(u) {
  var s = String(u).trim().split('#')[0].split('?')[0];
  s = s.replace(/^https?:\/\/(www\.)?saadaa\.in/i, '');
  if (s === '') s = '/';
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s.toLowerCase();
}

/** Clarity says PC / Mobile / Tablet; GA4 says desktop / mobile / tablet. */
function normalizeDevice_(d) {
  var s = String(d).trim().toLowerCase();
  return s === 'pc' ? 'desktop' : s;
}

/**
 * Turns the Clarity response into one merged row per segment:
 * { key, set, dims: {URL: '/products/x', Device: 'mobile'}, sessions, rage, dead, ... }
 * Percentages are re-weighted by sessions when several raw rows merge.
 */
function parseClarity_(data, set, minSample) {
  var meta = { rows: {}, truncated: false, sessions_covered: 0 };
  if (!Array.isArray(data)) return { segments: [], meta: meta };

  function num(row, k) {
    var v = Number(row[k]);
    return isFinite(v) ? v : 0;
  }
  function rawKey(row) {
    return set.dims.map(function (d) {
      var v = pick_(row, new RegExp('^' + d + '$', 'i'));
      return v === null || v === undefined ? '' : String(v);
    }).join('\u0001');
  }

  // Pass 1: sessions per raw row, used to weight averages that come without a count.
  var rawSessions = {};
  data.forEach(function (metric) {
    if (String(metric && metric.metricName || '').toLowerCase() !== 'traffic') return;
    (metric.information || []).forEach(function (row) {
      rawSessions[rawKey(row)] = num(row, 'totalSessionCount');
    });
  });

  var map = {};
  function segFor(row) {
    var dims = {};
    var parts = [];
    set.dims.forEach(function (d) {
      var v = pick_(row, new RegExp('^' + d + '$', 'i'));
      v = (v === null || v === undefined || String(v).trim() === '') ? '(none)' : String(v).trim();
      if (d === 'URL') v = normalizeUrl_(v);
      if (d === 'Device') v = normalizeDevice_(v);
      dims[d] = v;
      parts.push(v);
    });
    var key = parts.join(' | ');
    if (!map[key]) map[key] = { key: key, set: set.name, dims: dims, rawRows: 0, a: {} };
    return map[key];
  }
  function add(a, k, v) { a[k] = (a[k] || 0) + v; }

  data.forEach(function (metric) {
    var name = String(metric && metric.metricName || '');
    var lname = name.toLowerCase();
    var info = Array.isArray(metric && metric.information) ? metric.information : [];
    meta.rows[name] = info.length;
    if (info.length >= CLARITY_ROW_CAP) meta.truncated = true;
    info.forEach(function (row) {
      var seg = segFor(row);
      var a = seg.a;
      var kind = CLARITY_PCT_METRICS[lname];
      if (kind) {
        var s = num(row, 'sessionsCount');
        add(a, kind + '_n', s);
        add(a, kind + '_hit', s * num(row, 'sessionsWithMetricPercentage') / 100);
      } else if (lname === 'traffic') {
        var t = num(row, 'totalSessionCount');
        seg.rawRows++;
        add(a, 'sessions', t);
        add(a, 'bots', num(row, 'totalBotSessionCount'));
        add(a, 'users', num(row, 'distinctUserCount'));
        add(a, 'pps_w', t * num(row, 'pagesPerSessionPercentage'));
        meta.sessions_covered += t;
      } else if (lname === 'scrolldepth') {
        var ws = rawSessions[rawKey(row)] || 1;
        add(a, 'scroll_w', ws * num(row, 'averageScrollDepth'));
        add(a, 'scroll_n', ws);
      } else if (lname === 'engagementtime') {
        var we = rawSessions[rawKey(row)] || 1;
        add(a, 'total_w', we * num(row, 'totalTime'));
        add(a, 'active_w', we * num(row, 'activeTime'));
        add(a, 'time_n', we);
      }
    });
  });

  // Each metric returns its own 1,000-row subset, so a page can have 129 sessions in
  // Traffic but only 2 in ScriptErrorCount. A percentage counts only when its own
  // sample is at least minSample sessions.
  function pct(a, kind) {
    return (a[kind + '_n'] || 0) >= minSample
      ? Math.round(10000 * a[kind + '_hit'] / a[kind + '_n']) / 100 : null;
  }
  var segments = [];
  for (var k in map) {
    var m = map[k];
    var a = m.a;
    var sample = null; // smallest sample behind any reported percentage
    var biggest = 0;
    for (var kk in CLARITY_PCT_METRICS) {
      var n = a[CLARITY_PCT_METRICS[kk] + '_n'] || 0;
      if (n > biggest) biggest = n;
      if (n >= minSample && (sample === null || n < sample)) sample = n;
    }
    var r = {
      key: m.key, set: m.set, dims: m.dims, rawRows: m.rawRows,
      sessions: a.sessions !== undefined ? a.sessions : biggest,
      sample: sample,
      bots: a.bots === undefined ? null : a.bots,
      users: a.users === undefined ? null : a.users,
      pagesPerSession: a.sessions > 0 ? a.pps_w / a.sessions : null,
      rage: pct(a, 'rage'), dead: pct(a, 'dead'), quickback: pct(a, 'quickback'),
      script: pct(a, 'script'), errorclick: pct(a, 'errorclick'), excessive: pct(a, 'excessive'),
      scrollDepth: a.scroll_n > 0 ? a.scroll_w / a.scroll_n : null,
      totalTime: a.time_n > 0 ? a.total_w / a.time_n : null,
      activeTime: a.time_n > 0 ? a.active_w / a.time_n : null
    };
    r.score = (r.rage || 0) * 2 + (r.script || 0) * 2 + (r.errorclick || 0) +
      (r.dead || 0) + (r.quickback || 0);
    segments.push(r);
  }
  segments.sort(function (x, y) { return y.sessions - x.sessions; });
  meta.segments = segments.length;
  return { segments: segments, meta: meta };
}

/** Segments worth showing in Slack: a big enough sample, highest frustration first. */
function clarityTop_(cfg, rows, n) {
  return rows.filter(function (r) { return r.sample >= cfg.CLARITY_MIN_SESSIONS && r.score > 0; })
    .sort(function (a, b) { return b.score - a.score; })
    .slice(0, n);
}

/* ========================================================================== */
/* SLACK MESSAGE                                                              */
/* ========================================================================== */

function num_(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function pct_(r) {
  return r === null ? 'n/a' : (r * 100).toFixed(1) + '%';
}
function change_(c) {
  if (c === null) return '';
  return (c >= 0 ? '+' : '') + Math.round(c * 100) + '%';
}
function shortPath_(p) {
  p = String(p).replace(/^https?:\/\/[^\/]+/i, '');
  return p.length > 70 ? p.slice(0, 67) + '...' : p;
}

/*
 * The report is up to three Slack messages, each with one table: the funnel (with the
 * header text), product pages, and Clarity. Slack's table block may be rejected for
 * incoming webhooks or limited to one table per message, so each message is sent on its
 * own and, if Slack rejects the table, sent again as a fixed-width text table.
 */

/** { headers: [], rows: [[...]], align: ['left'|'right', ...] } -> Slack table block. */
function tableBlock_(t) {
  var cell = function (v) {
    return { type: 'raw_text', text: String(v === null || v === undefined || v === '' ? '–' : v) };
  };
  return {
    type: 'table',
    column_settings: t.align.map(function (a, i) { return i === 0 ? { is_wrapped: true } : { align: a }; }),
    rows: [t.headers.map(cell)].concat(t.rows.map(function (r) { return r.map(cell); }))
  };
}

/** The same table as fixed-width text in a code block. */
function monoTable_(t) {
  var all = [t.headers].concat(t.rows).map(function (r) {
    return r.map(function (v) { return String(v === null || v === undefined || v === '' ? '–' : v); });
  });
  var widths = t.headers.map(function (_, i) {
    return Math.max.apply(null, all.map(function (r) { return r[i].length; }));
  });
  var lines = all.map(function (r) {
    return r.map(function (v, i) {
      var pad = new Array(widths[i] - v.length + 1).join(' ');
      return t.align[i] === 'right' ? pad + v : v + pad;
    }).join('  ').replace(/\s+$/, '');
  });
  return '```\n' + lines.join('\n') + '\n```';
}

function section_(text) {
  return { type: 'section', text: { type: 'mrkdwn', text: String(text).slice(0, 2900) } };
}

/** One message: intro lines, an optional table, closing lines. */
function message_(intro, table, outro) {
  var head = intro.filter(function (l) { return l; }).join('\n');
  var tail = (outro || []).filter(function (l) { return l; }).join('\n');
  var blocks = [];
  var fallback = [];
  if (head) { blocks.push(section_(head)); fallback.push(section_(head)); }
  if (table) {
    blocks.push(tableBlock_(table));
    fallback.push(section_(monoTable_(table)));
  }
  if (tail) { blocks.push(section_(tail)); fallback.push(section_(tail)); }
  return { text: String(intro[0] || 'Website drop-off report').replace(/[*_]/g, ''), blocks: blocks, fallback: fallback };
}

function flagMark_(flag) {
  return flag === 'down' ? '🔴' : flag === 'up' ? '🟢' : '';
}

function buildMessages_(cfg, win, fr, pr, clarity) {
  var tz = cfg.GA4_TIMEZONE;
  var hours = Math.round((win.endMs - win.startMs) / HOUR_MS);
  var title = '*Website drop-off report: ' +
    Utilities.formatDate(new Date(win.startMs), tz, 'd MMM, HH:mm') + ' to ' +
    Utilities.formatDate(new Date(win.endMs), tz, 'HH:mm') + ' (' + hours + ' h)*';
  var messages = [];

  if (fr.noData) {
    messages.push(message_([title, ':hourglass: GA4 has no data for this window yet. Raise `LAG_HOURS` (now ' +
      cfg.LAG_HOURS + ') if this keeps happening.'], null));
  } else {
    var intro = [title];
    intro.push(fr.nBase === 0
      ? '_No baseline data found for yesterday or last week, so only current numbers are shown._'
      : '_Sessions at each step · share that continued from the step before (change vs the same slot yesterday and 7 days ago)._');
    intro.push(campaignNote_(cfg, win));
    if (fr.incomplete) {
      intro.push(':warning: Only ' + num_(fr.curTotal) + ' sessions against a usual ' + num_(fr.baseAvgTotal) +
        '. GA4 has probably not finished processing this window, so nothing is flagged. ' +
        'Raise `LAG_HOURS` (now ' + cfg.LAG_HOURS + ') if this repeats.');
    }

    // Funnel: one row per step, one column per device.
    var lines = fr.lines.filter(function (l) { return l.device === 'all devices' || l.steps[0].count; });
    var funnel = {
      headers: ['Step'].concat(lines.map(function (l) { return l.device; })),
      align: ['left'].concat(lines.map(function () { return 'right'; })),
      rows: (lines[0] ? lines[0].steps : []).map(function (s0, i) {
        return [s0.label].concat(lines.map(function (l) {
          var s = l.steps[i];
          if (i === 0) return num_(s.count);
          var t = num_(s.count) + ' · ' + pct_(s.rate);
          if (s.change !== null) t += ' (' + change_(s.change) + ')';
          var mark = flagMark_(s.flag);
          return mark ? t + ' ' + mark : t;
        }));
      })
    };
    messages.push(message_(intro, funnel));

    // Product pages: worse, better and watched in one table.
    var pageRows = [];
    var addPages = function (list, status) {
      list.forEach(function (p) {
        pageRows.push([shortPath_(p.path), p.device, pct_(p.rate), p.baseRate === null ? '' : pct_(p.baseRate),
          change_(p.change), num_(p.views), status]);
      });
    };
    if (!fr.incomplete) {
      addPages(pr.worse, '🔴 worse');
      addPages(pr.better, '🟢 better');
    }
    if (cfg.WATCH.length) addPages(pr.watch, '👁 watched');
    if (pageRows.length) {
      messages.push(message_([
        '*Product pages: add-to-cart rate vs usual*',
        fr.incomplete ? '' : '_' + pr.worse.length + ' of ' + pr.worseTotal + ' worse and ' + pr.better.length +
          ' of ' + pr.betterTotal + ' better past the ' + cfg.PAGE_CHANGE_PCT + '% threshold' +
          (cfg.WATCH.length ? ', plus the watch list' : '') + '._'
      ], {
        headers: ['Page', 'Device', 'Add to cart', 'Usual', 'Change', 'Sessions', 'Status'],
        align: ['left', 'left', 'right', 'right', 'right', 'right', 'left'],
        rows: pageRows
      }));
    } else if (!fr.incomplete) {
      messages.push(message_(['*Product pages:* none moved past the ' + cfg.PAGE_CHANGE_PCT + '% threshold.' +
        (cfg.WATCH.length ? ' No traffic on the watched pages in this window or the baseline.' : '')], null));
    }
  }

  // Clarity: rolling 24 h, not this window.
  if (clarity.status === 'ok') {
    var top = clarityTop_(cfg, clarity.rows, 5);
    var cIntro = ['*Clarity frustration signals ' + clarity.label + '*',
      '_Rolling last 24 h, not this window; % of sessions._'];
    var cOutro = [];
    if (clarity.meta && clarity.meta.truncated) {
      cOutro.push('_Clarity returned its 1,000-row maximum, so this covers ' +
        num_(clarity.meta.sessions_covered) + ' sessions, not all traffic._');
    }
    var p1 = function (v) { return v ? v.toFixed(1) + '%' : ''; };
    if (top.length) {
      messages.push(message_(cIntro, {
        headers: ['Segment', 'Rage clicks', 'Dead clicks', 'Error clicks', 'Script errors', 'Quick backs', 'Sessions'],
        align: ['left', 'right', 'right', 'right', 'right', 'right', 'right'],
        rows: top.map(function (r) {
          return [shortPath_(r.key), p1(r.rage), p1(r.dead), p1(r.errorclick), p1(r.script), p1(r.quickback),
            num_(r.sample) + '+'];
        })
      }, cOutro));
    } else {
      cIntro.push('No segment with ' + cfg.CLARITY_MIN_SESSIONS + '+ sessions showed frustration signals.');
      messages.push(message_(cIntro, null, cOutro));
    }
  } else {
    messages.push(message_(['_Clarity: ' + (clarity.note || 'not available this run') + '_'], null));
  }
  return messages;
}

/** Posts one message; if Slack rejects the table, posts the fixed-width version instead. */
function postMessage_(webhookUrl, msg) {
  var send = function (blocks) {
    return UrlFetchApp.fetch(webhookUrl, {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ text: msg.text, blocks: blocks })
    });
  };
  var res = send(msg.blocks);
  if (res.getResponseCode() === 200) return 'table';
  console.warn('Slack rejected the table (HTTP ' + res.getResponseCode() + ': ' +
    res.getContentText().slice(0, 200) + '). Sending the text version.');
  res = send(msg.fallback);
  if (res.getResponseCode() !== 200) {
    throw new Error('Slack rejected the message (HTTP ' + res.getResponseCode() + '): ' + res.getContentText().slice(0, 300));
  }
  return 'text';
}

/**
 * Posts the report. The first message must arrive (the window is only marked as done
 * after it); a later one failing is logged so the window is not reported twice.
 */
function postReport_(webhookUrl, messages) {
  messages.forEach(function (m, i) {
    if (i === 0) {
      console.log('Slack message 1 sent as ' + postMessage_(webhookUrl, m) + '.');
      return;
    }
    try {
      console.log('Slack message ' + (i + 1) + ' sent as ' + postMessage_(webhookUrl, m) + '.');
    } catch (e) {
      console.error('Slack message ' + (i + 1) + ' failed (report continues): ' + e);
    }
  });
}

function postSlack_(webhookUrl, text) {
  // Slack section blocks hold 3,000 characters, so split on line breaks.
  var chunks = [];
  var buf = '';
  String(text).split('\n').forEach(function (line) {
    if (line.length > 2800) line = line.slice(0, 2797) + '...';
    if ((buf + '\n' + line).length > 2800) { chunks.push(buf); buf = line; }
    else buf = buf === '' ? line : buf + '\n' + line;
  });
  if (buf !== '') chunks.push(buf);
  chunks = chunks.filter(function (c) { return c.trim() !== ''; }).slice(0, 45);

  var payload = {
    text: chunks.length ? chunks[0].split('\n')[0].replace(/\*/g, '') : 'Website drop-off report',
    blocks: chunks.map(function (c) { return { type: 'section', text: { type: 'mrkdwn', text: c } }; })
  };
  var res = UrlFetchApp.fetch(webhookUrl, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code !== 200) {
    throw new Error('Slack rejected the message (HTTP ' + code + '): ' + res.getContentText().slice(0, 300));
  }
}

/* ========================================================================== */
/* SUPABASE STORE (dashboard history)                                         */
/* ========================================================================== */

function round_(n, digits) {
  if (n === null || n === undefined || !isFinite(n)) return null;
  var f = Math.pow(10, digits);
  return Math.round(n * f) / f;
}

/** Writes one run to Supabase in a single atomic call (public.ingest_run). */
function storeRun_(cfg, win, force, fr, pr, clarity, totals, totalsYesterday, extras) {
  if (!cfg.SUPABASE_URL || !cfg.SUPABASE_SECRET_KEY) return;

  var stages = stageList_(cfg);
  var funnel = [];
  fr.lines.forEach(function (line) {
    line.steps.forEach(function (s, i) {
      funnel.push({
        device: line.device, step_index: i, event_name: stages[i].key, label: s.label,
        sessions: s.count, baseline_avg: round_(s.baseAvg, 2), rate: round_(s.rate, 6),
        baseline_rate: round_(s.baseRate, 6), change: round_(s.change, 6), flag: s.flag,
        yesterday_sessions: s.yCount, yesterday_rate: round_(s.yRate, 6)
      });
    });
  });

  // Flagged and watched pages first, then the busiest pages, up to MAX_STORED_PAGES.
  var pages = pr.all.slice().sort(function (a, b) {
    var ka = (a.flag || a.isWatched) ? 1 : 0;
    var kb = (b.flag || b.isWatched) ? 1 : 0;
    return (kb - ka) || (b.views - a.views);
  }).slice(0, cfg.MAX_STORED_PAGES).map(function (p) {
    return {
      path: p.path, device: p.device, views: p.views, add_to_cart: p.atc,
      rate: round_(p.rate, 6), baseline_views_avg: round_(p.baseViewsAvg, 2),
      baseline_rate: round_(p.baseRate, 6), change: round_(p.change, 6),
      impact: round_(p.impact, 2), is_product: p.isProduct, is_watched: p.isWatched, flag: p.flag,
      yesterday_views: p.yViews, yesterday_add_to_cart: p.yAtc
    };
  });

  var payload = {
    window_start: new Date(win.startMs).toISOString(),
    window_end: new Date(win.endMs).toISOString(),
    is_test: !!force,
    data_state: fr.noData ? 'no_data' : (fr.incomplete ? 'incomplete' : 'ok'),
    baselines_used: fr.nBase,
    sessions: totals ? totals.sessions : null,
    transactions: totals ? totals.transactions : null,
    revenue: totals ? round_(totals.revenue, 2) : null,
    page_view_sessions: fr.curTotal,
    baseline_page_view_sessions: round_(fr.baseAvgTotal, 2),
    yesterday_sessions: totalsYesterday ? totalsYesterday.sessions : null,
    yesterday_page_view_sessions: fr.yesterdayTotal,
    clarity_status: clarity.status,
    clarity_note: clarity.note || null,
    clarity_set: clarity.set || null,
    clarity_meta: clarity.meta || null,
    settings: {
      lag_hours: cfg.LAG_HOURS, funnel_change_pct: cfg.FUNNEL_CHANGE_PCT,
      page_change_pct: cfg.PAGE_CHANGE_PCT, min_stage_sessions: cfg.MIN_STAGE_SESSIONS,
      min_page_sessions: cfg.MIN_PAGE_SESSIONS, watch_paths: cfg.WATCH, timezone: cfg.GA4_TIMEZONE
    },
    funnel: funnel,
    pages: pages,
    traffic: extras ? extras.traffic : [],
    collections: extras ? extras.collections : [],
    removals: extras ? extras.removals || [] : [],
    searches: extras ? extras.searches || [] : [],
    clarity: clarity.rows.filter(function (r) {
      return r.sessions >= cfg.CLARITY_STORE_MIN_SESSIONS;
    }).slice(0, cfg.MAX_STORED_CLARITY).map(function (r) {
      var row = {
        seg_key: r.key, dimension_set: r.set, sessions: r.sessions, sample_sessions: r.sample,
        bot_sessions: r.bots,
        distinct_users: r.users, pages_per_session: round_(r.pagesPerSession, 4),
        rage_pct: r.rage, dead_pct: r.dead, quickback_pct: r.quickback, script_error_pct: r.script,
        error_click_pct: r.errorclick, excessive_scroll_pct: r.excessive,
        scroll_depth: round_(r.scrollDepth, 2), total_time: round_(r.totalTime, 2),
        active_time: round_(r.activeTime, 2), score: round_(r.score, 4), raw_rows: r.rawRows
      };
      for (var d in r.dims) row[CLARITY_DIM_COLUMNS[d]] = r.dims[d];
      return row;
    })
  };

  var res = UrlFetchApp.fetch(cfg.SUPABASE_URL.replace(/\/+$/, '') + '/rest/v1/rpc/ingest_run', {
    method: 'post',
    contentType: 'application/json',
    headers: supabaseHeaders_(cfg),
    payload: JSON.stringify({ p: payload }),
    muteHttpExceptions: true
  });
  var code = res.getResponseCode();
  if (code !== 200) {
    throw new Error('Supabase rejected the run (HTTP ' + code + '): ' + res.getContentText().slice(0, 300));
  }
  console.log('Stored run ' + res.getContentText() + ' in Supabase (' + pages.length + ' pages, ' +
    payload.traffic.length + ' traffic rows, ' + payload.collections.length + ' collections, ' +
    payload.removals.length + ' removal rows, ' + payload.searches.length + ' search terms).');
}

/* ========================================================================== */
/* OPTIONAL SHEET LOG                                                         */
/* ========================================================================== */

function logRun_(cfg, win, fr) {
  if (!cfg.LOG_SPREADSHEET_ID) return;
  var ss = SpreadsheetApp.openById(cfg.LOG_SPREADSHEET_ID);
  var sheet = ss.getSheetByName('RunLog') || ss.insertSheet('RunLog');
  var header = ['logged_at', 'window_start', 'window_end', 'device', 'data_state'];
  fr.lines[0].steps.forEach(function (s) { header.push(s.label, s.label + ' (usual)'); });
  if (sheet.getLastRow() === 0) sheet.appendRow(header);

  var tz = cfg.GA4_TIMEZONE;
  var fmt = function (ms) { return Utilities.formatDate(new Date(ms), tz, 'yyyy-MM-dd HH:mm'); };
  var state = fr.noData ? 'no data' : (fr.incomplete ? 'incomplete' : 'ok');
  var rows = fr.lines.map(function (line) {
    var row = [fmt(Date.now()), fmt(win.startMs), fmt(win.endMs), line.device, state];
    line.steps.forEach(function (s) {
      row.push(s.count, s.baseAvg === null ? '' : Math.round(s.baseAvg));
    });
    return row;
  });
  if (rows.length) {
    sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    SpreadsheetApp.flush();
  }
}

/* ========================================================================== */
/* SETUP AND TEST HELPERS                                                     */
/* ========================================================================== */

function installTrigger() {
  getConfig_(); // fail early if properties are missing
  removeTriggers();
  ScriptApp.newTrigger('runDropoffReport').timeBased().everyHours(3).create();
  console.log('Installed: runDropoffReport every 3 hours (8 runs a day).');
}

function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'runDropoffReport') ScriptApp.deleteTrigger(t);
  });
}

function testSlack() {
  var cfg = getConfig_();
  postSlack_(cfg.SLACK_WEBHOOK_URL, ':white_check_mark: *Website drop-off bot is connected to this channel.*');
  console.log('Sent. Check the Slack channel.');
}

/** Shows the newest hour GA4 has data for, so you can choose LAG_HOURS. */
function checkGa4Freshness() {
  var cfg = getConfig_();
  var tz = cfg.GA4_TIMEZONE;
  var res = AnalyticsData.Properties.runReport({
    dateRanges: [{ startDate: 'yesterday', endDate: 'today' }],
    dimensions: [{ name: 'dateHour' }],
    metrics: [{ name: 'sessions' }],
    orderBys: [{ dimension: { dimensionName: 'dateHour' }, desc: true }],
    limit: 12
  }, 'properties/' + cfg.GA4_PROPERTY_ID);
  var rows = (res && res.rows) || [];
  if (!rows.length) {
    console.log('GA4 returned no rows for yesterday and today. Check GA4_PROPERTY_ID and your access.');
    return;
  }
  console.log('Current hour in ' + tz + ': ' + Utilities.formatDate(new Date(), tz, 'yyyyMMddHH'));
  rows.forEach(function (r) {
    console.log('GA4 hour ' + r.dimensionValues[0].value + ' -> ' + r.metricValues[0].value + ' sessions');
  });
  console.log('Set LAG_HOURS to (current hour minus newest GA4 hour that looks fully populated) plus 1.');
  if (res.metadata && res.metadata.timeZone && res.metadata.timeZone !== tz) {
    console.log('WARNING: GA4 property time zone is ' + res.metadata.timeZone +
      ' but GA4_TIMEZONE is ' + tz + '. Set GA4_TIMEZONE to match.');
  }
}

/**
 * Lists every GA4 event name of the last 7 days with its session count, so checkout
 * steps sent by GoKwik (mobile number entered, OTP verified, address added) can be
 * found and added to the funnel. Does not use Clarity or post to Slack.
 */
function listEvents() {
  var cfg = getConfig_();
  var rows = ga4Run_(cfg, {
    dateRanges: [{ startDate: '7daysAgo', endDate: 'yesterday' }],
    dimensions: [{ name: 'eventName' }],
    metrics: [{ name: 'sessions' }, { name: 'eventCount' }],
    orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
    limit: 500
  });
  var checkoutLike = /otp|login|verif|phone|mobile|gokwik|gk_|kwik|checkout|address|shipping|payment|cod|upi/i;
  console.log(rows.length + ' event names in the last 7 days (sessions, event count):');
  rows.forEach(function (r) {
    var name = r.dimensionValues[0].value;
    console.log((checkoutLike.test(name) ? '>> ' : '   ') + name + ': ' +
      r.metricValues[0].value + ' sessions, ' + r.metricValues[1].value + ' events');
  });
  console.log('Lines marked >> look checkout-related. Paste the whole list to Claude.');
}

/** Uses ONE of the 10 daily Clarity calls. Prints the response shape. */
function testClarity() {
  var cfg = getConfig_();
  if (!cfg.CLARITY_API_TOKEN) throw new Error('Set CLARITY_API_TOKEN first.');
  if (!claimClarityCall_(cfg)) throw new Error('Clarity call budget used up: ' + cfg.CLARITY_MAX_CALLS_PER_DAY + ' calls in the last 24 hours.');
  var set = claritySetFor_(cfg, Date.now());
  console.log('Dimension set: ' + set.name + ' (' + set.dims.join(', ') + ')');
  var res = callClarity_(cfg, set.dims);
  console.log('HTTP ' + res.code);
  if (res.code !== 200) { console.log(res.body.slice(0, 500)); return; }
  var data = JSON.parse(res.body);
  data.forEach(function (m) {
    var info = m.information || [];
    console.log(m.metricName + ': ' + info.length + ' rows. First row: ' + JSON.stringify(info[0] || {}));
  });
  var parsed = parseClarity_(data, set, cfg.CLARITY_MIN_METRIC_SESSIONS);
  console.log('Meta: ' + JSON.stringify(parsed.meta));
  console.log('Top by frustration: ' + JSON.stringify(clarityTop_(cfg, parsed.segments, 5)));
}
