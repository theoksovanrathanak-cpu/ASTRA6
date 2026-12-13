/* The terminal bundle, mounted in a headless DOM with a recording canvas.

   This is a wiring test, not a maths test: it proves the page boots, that a real frame from
   the API reaches the footprint renderer, that the bid column really is drawn to the left of
   the ask column, that every panel and control exists, and that the estimate warning is on
   screen rather than buried. Every calculation is proven in tests/tape_test.py. */

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.dirname(__dirname);
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else {
    fail++;
    console.log('  FAIL ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra)));
  }
}

const bundle = fs.readFileSync(path.join(ROOT, 'terminal', 'assets', 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'terminal', 'assets', 'app.css'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'terminal', 'index.html'), 'utf8');

function bar(t0, delta, levels) {
  const buy = levels.reduce((a, r) => a + r[1], 0);
  const sell = levels.reduce((a, r) => a + r[2], 0);
  return { t0, t1: t0 + 60, open: levels[0][0], high: levels[0][0], low: levels[levels.length - 1][0],
    close: levels[0][0], buy, sell, flat: 0, ticks: buy + sell, delta,
    volume: buy + sell, levels, estimated: true };
}

const frame = {
  symbol: 'XAUUSD', instruments: ['XAUUSD', 'XAUUSD247'], tf: 60, step: 0.05, decimals: 2, points: 40,
  first_ts: 1795700000, last_ts: 1795700180,
  bars: [
    bar(1795700000, 4, [[3571.10, 3, 1, 0], [3571.05, 1, 2, 0]]),
    bar(1795700060, -2, [[3571.20, 2, 4, 0], [3571.15, 4, 1, 0]]),
    bar(1795700120, 6, [[3571.30, 5, 1, 0], [3571.25, 2, 0, 0]]),
  ],
  cvd: [4, 2, 8],
  session: { start: 1795651200, delta: 8 },
  imbalance: { ratio: 3, stacked: 3, bars: [
    { t0: 1795700000, marks: [], stacks: [] },
    { t0: 1795700060, marks: [{ price: 3571.15, side: 'buy', ratio: 4.0 }], stacks: [] },
    { t0: 1795700120, marks: [{ price: 3571.30, side: 'buy', ratio: 5.0 }],
      stacks: [{ side: 'buy', from: 3571.25, to: 3571.30, levels: 2 }] },
  ] },
  absorption: [{ price: 3571.15, volume: 12, buy: 6, sell: 6, candles: 3, net_share: 0 }],
  exhaustion: [{ t0: 1795700060, volume: 9, range: 0.05, delta: -2, side: 'sell' }],
  aggressive: [{ t0: 1795700120, side: 'buy', share: 0.75, delta: 6 }],
  divergence: [{ t0: 1795700060, side: 'bearish', price: 3571.20, cvd: 2 }],
  profile: { poc: 3571.30, vah: 3571.30, val: 3571.10, total: 26,
    hvn: [3571.30], lvn: [3571.05], value_area: 0.7, estimate: true,
    levels: [[3571.30, 7, 1, 0, 8], [3571.25, 2, 0, 0, 2], [3571.20, 2, 4, 0, 6],
      [3571.15, 4, 1, 0, 5], [3571.10, 3, 1, 0, 4], [3571.05, 1, 2, 0, 3]] },
  feed: { status: 'live', connected: true, age: 0.4, stale: false, price: 3571.32, error: '',
    bid: 3571.12, ask: 3571.16, spread: 0.04, quote_ts: 1795700180, quote_age: 0.3 },
  archive: { ticks: 412, first_ts: 1795699000, last_ts: 1795700180, persistent: true, kept_days: 4 },
  settings: { tf: 60, step: 0.05, bars: 90, ratio: 3, stack: 3, minutes: 240,
    timeframes: [15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 86400], steps: [0.01, 0.05, 0.1, 0.25, 0.5, 1] },
  provenance: { vol_kind: 'tick_rule_estimate', label: 'estimated', note: 'counted ticks' },
  quality: { source: 'Exness Trading API', kind: 'broker_quotes', volume: 'tick_count',
    classification: 'estimated_tick_rule', events: 1284, invalid: 2, duplicates: 3, late: 1,
    rejected: 0, messages: 900, age_ms: 400, candles: 3, points: 40, tf: 60, history: true },
  note: 'estimate',
  market: { open: true, reason: 'quotes', opens_at: null, detail: '' },
  server_ts: 1795700181,
};

const calls = [];
function makeCtx(el) {
  const own = (el && (el.__rec = el.__rec || []));
  const rec = (name) => (...args) => {
    calls.push([name, ...args]);
    if (own) own.push([name, ...args]);
  };
  return new Proxy({}, {
    get(t, k) {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 5 });
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'canvas') return { width: 900, height: 560 };
      if (k in t) return t[k];
      return rec(String(k));
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function boot(payload, opts) {
  const dom = new JSDOM(html.replace(/<script[^>]*><\/script>/, '').replace(/<link[^>]*>/, ''), {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'https://desento.test/',
  });
  const { window } = dom;

  window.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() { this.cb([]); } disconnect() {} };
  window.devicePixelRatio = 1;
  window.HTMLCanvasElement.prototype.getContext = function () { return makeCtx(this); };
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return 1000; } });
  Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get() { return 420; } });
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });

  const OPEN_AT = Math.floor(Date.UTC(2026, 8, 27, 22, 5) / 1000);
  const shutWire = Object.assign({}, payload, {
    bars: [], cvd: [], points: 0,
    history: { bars: 0, kind: 'venue_candles', note: 'venue fetch failed: Exness API is not configured' },
    imbalance: { ratio: 3, stacked: 3, bars: [] },
    absorption: [], exhaustion: [], aggressive: [], divergence: [], profile: {},
    feed: Object.assign({}, payload.feed, { status: 'closed', connected: false, price: null,
      bid: null, ask: null, age: null, stale: true }),
    market: { open: false, reason: 'weekend', opens_at: OPEN_AT,
      detail: 'Gold opens Sunday 22:05 UTC.' },
    archive: { ticks: 0, first_ts: null, last_ts: null, persistent: false, durable: false, kept_days: 4 },
  });
  const base = (opts && opts.closed) ? shutWire : payload;
  const HIST = ((base.bars && base.bars.length) ? [0, 1, 2, 3] : []).map((k) => {
    const t0 = base.bars[0].t0 - (4 - k) * 60;
    const px = 3570 + k * 0.2;
    return { t0, t1: t0 + 60, open: px, high: px + 0.4, low: px - 0.3, close: px + 0.1,
      buy: 0, sell: 0, flat: 0, ticks: 0, delta: 0, volume: 12 + k, levels: [],
      estimated: false, hist: true, vol_src: 'venue' };
  });
  const wire = (opts && opts.hist)
    ? Object.assign({}, base, {
      bars: HIST.concat(base.bars),
      cvd: HIST.map(() => 0).concat(base.cvd),
      history: { bars: 4, kind: 'venue_candles', note: 'venue OHLC to the left of the counted tape' },
      feed: (opts && opts.noquote)
        ? Object.assign({}, base.feed, { price: null, bid: null, ask: null, age: null,
          connected: false, status: 'quiet', stale: true })
        : base.feed,
    })
    : base;

  window.__ws = null;
  window.WebSocket = class {
    constructor(url) {
      window.__ws = this;
      this.url = url;
      setTimeout(() => {
        if (this.onopen) this.onopen();
        if (this.onmessage) this.onmessage({ data: JSON.stringify(wire) });
      }, 5);
    }
    close() { if (this.onclose) this.onclose(); }
    send() {}
  };

  const nowS = Math.floor(Date.now() / 1000);
  const calPayload = {
    status: 'ok', updated: nowS,
    next_high: { time: Math.floor(Date.UTC(2026, 10, 30, 8, 30) / 1000), title: 'NBS Manufacturing PMI',
      currency: 'CN', impact: 'High', forecast: '50.2', previous: '50.0', actual: '', unit: '' },
    calendar: [
      { time: Math.floor(Date.UTC(2026, 10, 30, 8, 30) / 1000), title: 'NBS Manufacturing PMI',
        currency: 'CN', impact: 'High', forecast: '50.2', previous: '50.0', actual: '', unit: '' },
    ],
    source: 'TradingView economic calendar', real: true,
  };
  const goldPayload = {
    status: 'ok', market: 'XAUUSD', bias: 'SELL', label: 'gold-negative headlines',
    score: -0.512, confidence: 51, buy: 2, sell: 5, voters: 7, freshest_h: 0.6,
    stale: false, market_open: true, reopen_at: null, period_s: 90,
    next_update: nowS + 10, now: nowS, next_in: 10, news_age: 2280,
    feeds: Array.from({ length: 13 }, (_, i) => ({ name: i === 0 ? 'ZeroHedge' : 'wire ' + i, age: 600 + i * 60 })),
    stories: [
      { title: 'Gold price stalls near $3,570 as Fed hike bets keep bulls at bay', impact: 'SELL',
        weight: 2, strength: 2, why: 'hawkish Fed language weighs on gold', source: 'Reuters',
        time: nowS - 2280, url: 'https://example.com/a', gold: true },
    ],
    watch: [], real: true,
  };
  const ownerPayload = opts && opts.owner
    ? { signed_in: true, owner: true, email: 'owner@desento.test', google_ready: false, client_id: null }
    : { signed_in: false, owner: false, google_ready: false, client_id: null };
  const posts = [];
  window.__posts = posts;

  window.fetch = async (url, init) => {
    const u = String(url);
    const down = opts && opts.down;
    const method = (init && init.method) || 'GET';
    if (u.indexOf('/api/signals') === 0) {
      if (method === 'POST') {
        const body = JSON.parse((init && init.body) || '{}');
        posts.push(body);
        if (opts && opts.sigreply) return opts.sigreply(body);
        return { ok: true, status: 200, json: async () => ({ ok: true, pushed: 2, devices: 2,
          signal: Object.assign({ id: 's1', at: 1795700181, by: 'owner', status: 'open' }, body) }) };
      }
      const posted = posts.length ? [Object.assign({ id: 's1', at: 1795700181, status: 'open' },
        posts[posts.length - 1])] : [];
      return { ok: true, status: 200, json: async () => ({ signals: posted.length ? posted : ((opts && opts.signals) || []) }) };
    }
    if (u.indexOf('/api/chat') === 0 && method === 'POST') {
      const body = JSON.parse((init && init.body) || '{}');
      window.__asks = window.__asks || [];
      window.__asks.push(body);
      const rep = (opts && opts.chatreply) ? opts.chatreply(body) : {
        ok: true, intent: 'price', tone: 'ok', chips: ['price', 'signal'],
        reply: 'XAUUSD 3,571.32 · bid 3,571.27 / ask 3,571.37 · 0.4 s old' };
      return { ok: true, status: 200, json: async () => rep };
    }
    if (u.indexOf('/api/push/status') === 0) {
      return { ok: true, status: 200, json: async () => ((opts && opts.push) || { ready: true, subscribers: 2 }) };
    }
    if (u.indexOf('/api/calendar') === 0) return { ok: true, json: async () => (down ? { status: 'error' } : calPayload) };
    if (u.indexOf('/api/fundamentals/gold') === 0) return { ok: true, json: async () => (down ? { status: 'error' } : goldPayload) };
    if (u.indexOf('/api/owner/me') === 0) return { ok: true, json: async () => ownerPayload };
    return { ok: true, json: async () => payload };
  };
  window.requestAnimationFrame = (cb) => setTimeout(cb, 0);

  try {
    window.eval(bundle);
  } catch (e) {
    console.log('  FAIL the bundle threw while booting: ' + e.message);
    process.exit(1);
  }
  return window;
}

const window = boot(frame);
const doc = window.document;
const click = (w, sel) => {
  const el = (w || window).document.querySelector(sel);
  if (el) el.dispatchEvent(new (w || window).MouseEvent('click', { bubbles: true }));
  return !!el;
};

setTimeout(() => {
  const text = doc.body.textContent || '';
  const flat = text.split('\n').join(' ');
  const q = (s) => doc.querySelector(s);

  // ---------- navigation ----------
  ok('the page boots at all', text.length > 200);
  ok('the brand reads DESENTO with the product line', /DESENTO/.test(text) && /Order Flow Terminal/.test(text));
  ok('the estimate warning is in the header, not hidden in a tooltip',
    /estimated · tick rule/i.test(text));
  ok('the navigation carries the instrument picker', !!q('.symbtn') && /Auto/.test(q('.symbtn').textContent));
  click(window, '.symbtn');
  setTimeout(() => {
    const list = (doc.querySelector('.picklist') || {}).textContent || '';
    ok('the picker lists only the contracts the feed carries, with their status',
      /XAUUSD/.test(list) && /XAUUSD247/.test(list) && /receiving quotes/.test(list), list.slice(0, 120));
    ok('and says it will not offer a symbol the feed is not printing',
      /not offered/i.test(list));
    click(window, '.symbtn');
  }, 60);
  ok('it carries the live price', /3571\.32/.test(text));
  ok('and the change since the first candle on screen', /\+0\.22/.test(text), text.slice(0, 120));
  ok('the market state is named', /open/.test(flat));
  ok('the connection readout states the socket and the age of the quote', /live · 0\.4s/.test(flat));
  ok('a hamburger is present', !!q('.mbtn'));
  ok('the transport readout is still gone', !/transport/.test(text));

  // ---------- toolbar ----------
  ok('every timeframe is offered', ['15s', '30s', '1m', '2m', '5m', '15m']
    .every((t) => new RegExp('>' + t + '<').test(doc.body.innerHTML)));
  ok('all six footprint modes are offered', ['Bid × Ask', 'Delta', 'Volume', 'Imbalance', 'Bid volume', 'Ask volume']
    .every((m) => flat.indexOf(m) >= 0));
  ok('price aggregation, imbalance ratio, profile range and history are in the toolbar',
    /price/.test(flat) && /imbalance %/.test(flat) && /profile/.test(flat) && /history/.test(flat));

  // ---------- the footprint ----------
  ok('the chart is titled with the contract, the candle and the grid',
    /Footprint · XAUUSD · 1m · 0\.05 grid/.test(flat));
  ok('the legend says which side sits where', /cell = bid on the left, ask on the right/.test(flat));
  ok('a websocket to the tape endpoint was opened', !!window.__ws && /\/ws\/tape/.test(window.__ws.url));

  const drawn = calls.filter((c) => c[0] === 'fillText').map((c) => ({ t: String(c[1]), x: c[2], y: c[3] }));
  const at = (t) => drawn.filter((c) => c.t === t);
  // 3571.10 in the first candle: bid 1, ask 3. The bid number must sit left of the ask.
  const pair = [];
  at('1').forEach((a) => at('3').forEach((b) => { if (Math.abs(a.y - b.y) < 1) pair.push([a.x, b.x]); }));
  ok('the footprint draws the bid number left of the ask number on the same level',
    pair.some(([bx, ax]) => bx < ax), pair.slice(0, 4));
  ok('the canvas wrote price labels', drawn.some((c) => /^35\d\d\.\d\d$/.test(c.t)));
  ok('the canvas marked the POC line in the price gutter',
    drawn.some((c) => /^POC 35\d\d\.\d\d$/.test(c.t)));
  ok('the canvas marked the value area',
    drawn.some((c) => /^VAH /.test(c.t)) && drawn.some((c) => /^VAL /.test(c.t)));
  ok('a per-candle delta is printed in the column header',
    drawn.some((c) => c.t === '+4') && drawn.some((c) => c.t === '-2'));

  // ---------- sidebar ----------
  ok('the analytics column groups market, delta, volume and order flow',
    /Market/.test(flat) && /Delta/.test(flat) && /Volume/.test(flat) && /Order flow/.test(flat));
  ok('the session delta is printed from the payload', /Session\+8/.test(flat.replace(/\s/g, '')));
  ok('volume is split into the ask side and the bid side',
    /Ask side \(bought\)/.test(flat) && /Bid side \(sold\)/.test(flat));
  ok('the concentration of volume is reported', /Concentration/.test(flat));
  ok('imbalance counts are reported for both sides', /Ask imbalances/.test(flat) && /Bid imbalances/.test(flat));

  // ---------- lower analytics ----------
  ok('the cumulative delta panel is present', /Cumulative delta/.test(flat));
  ok('the delta histogram panel is present', /Delta per candle/.test(flat));
  ok('the volume profile panel names POC, VAH, VAL, HVN and LVN',
    /POC 3571\.30/.test(flat) && /VAH/.test(flat) && /VAL/.test(flat) && /HVN/.test(flat) && /LVN/.test(flat));
  ok('the profile says the value area is recalculated in the browser',
    /recalculated in the browser/.test(flat));

  // ---------- honesty ----------
  ok('the page states that volumes are counted quotes, not traded volume',
    /counted quotes, not reported traded volume/.test(flat));

  // ---------- settings ----------
  click(window, '[title="Settings"]');
  setTimeout(() => {
    const s = (doc.body.textContent || '').split('\n').join(' ');
    ok('the settings sheet opens from the navigation', /Chart settings/.test(s));
    ok('it offers the display mode, the numbers and the volume filter',
      /Display mode/.test(s) && /Numbers/.test(s) && /Volume filter/.test(s));
    ok('it offers the chart split, the sidebar and the value area',
      /Chart split/.test(s) && /Analytics sidebar/.test(s) && /Value area/.test(s));

    // switching a mode must repaint the cells and stick
    const modeBtn = [...doc.querySelectorAll('.toolbar .seg button')].find((b) => b.textContent === 'Delta');
    if (modeBtn) modeBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    setTimeout(() => {
      let stored = {};
      try { stored = JSON.parse(window.localStorage.getItem('desento_prefs_v1') || '{}'); } catch (e) { /* */ }
      ok('switching the footprint mode is remembered on the device', stored.mode === 'delta', stored);

      // ---------- drawer ----------
      click(window, '.mbtn');
      setTimeout(() => {
        const sheet = (doc.querySelector('.sheet') || {}).textContent || '';
        const f2 = sheet.split('\n').join(' ');
        ok('the drawer still leads with the economic calendar',
          /Economic calendar/.test(f2) && /NBS Manufacturing PMI/.test(f2) && /Open calendar/.test(f2));
        ok('the gold reading is in the drawer with its 90-second clock',
          /Gold fundamentals · XAUUSD/.test(f2) && /every 90 s/.test(f2) && /fastest:/.test(f2));
        ok('alerts and install are in the drawer',
          /Signal alerts on this device/.test(f2) && /Send a test card/.test(f2) && /Install Desento/.test(f2));
        ok('sign-in says plainly when Google is not configured',
          /not configured on this server/i.test(f2));

        // ---------- a shut exchange ----------
        const shut = JSON.parse(JSON.stringify(frame));
        shut.bars = [];
        shut.cvd = [];
        shut.points = 0;
        shut.imbalance.bars = [];
        shut.profile = { poc: null, vah: null, val: null, total: 0, hvn: [], lvn: [], levels: [] };
        shut.feed = { status: 'closed', connected: false, age: null, stale: true, price: null, error: '' };
        shut.market = { open: false, reason: 'daily_break',
          opens_at: Math.floor(Date.UTC(2026, 10, 26, 22, 2, 0) / 1000),
          detail: 'Gold is in its daily break, 20:58-22:02 UTC.' };
        shut.instruments = ['XAUUSD', 'XAUUSD247'];

        const f247 = JSON.parse(JSON.stringify(shut));
        f247.symbol = 'XAUUSD247';

        const w2 = boot(shut);
        const w3 = boot(f247);
        const w4 = boot(frame, { down: true });
        setTimeout(() => click(w4, '.mbtn'), 60);

        setTimeout(() => {
          const t2 = (w2.document.body.textContent || '').split('\n').join(' ');
          ok('a shut exchange is named on the chart, not left as a blank panel',
            /gold is not trading/i.test(t2), t2.slice(0, 180));
          ok('it says when gold reopens, in UTC', /Reopens\s*22:02 UTC/.test(t2));
          ok('and that nothing was invented to fill the gap',
            /nothing here is filled in with invented volume/i.test(t2));
          ok('the header carries the market state', /market|closed/i.test(t2) && /closed/.test(t2));
          ok('a shut ordinary contract offers the 24/7 one instead',
            /Chart XAUUSD247 instead/.test(t2));
          ok('a 24/7 contract is named as such in the header',
            /24\/7 gold/.test(w3.document.body.textContent || ''));

          setTimeout(() => {
            const t4 = ((w4.document.querySelector('.sheet') || {}).textContent || '').split('\n').join(' ');
            ok('with the drawer feeds down, the cards say so instead of inventing a reading',
              /calendar feed is unreachable right now/i.test(t4)
              && /gold feeds are unreachable right now/i.test(t4), t4.slice(0, 200));

            const bn = doc.querySelector('.bnav');
            // ---------- round 48: the price chart, the quote book, the shared view ----------
            ok('the price chart is a panel of its own, above the footprint',
              !!doc.querySelector('.pricepanel') && !!doc.querySelector('.footprintpanel'));
            const pcan = doc.querySelectorAll('.pricepanel canvas');
            ok('the price chart has drawn its candles',
              pcan.length === 1 && calls.filter((c) => c[0] === 'fillRect').length > 40);
            const drawn = calls.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
            ok('the price axis is labelled in the instrument\'s precision',
              drawn.some((t) => /^357\d\.\d\d$/.test(t)), drawn.slice(0, 6));
            ok('the chart prints the bid and the ask the wire sent',
              drawn.includes('BID 3571.12') && drawn.includes('ASK 3571.16'),
              drawn.filter((t) => /BID|ASK/.test(t)));
            ok('the current price line carries the live quote', drawn.includes('3571.32'));
            const flatH = flat.replace(/\s+/g, '');
            ok('the header quotes bid, ask and spread together',
              /bid3571\.12/.test(flatH) && /ask3571\.16/.test(flatH) && /spr0\.04/.test(flatH),
              flat.slice(0, 200));
            const ohlcEl = doc.querySelector('.pricepanel .ohlc');
            ok('the price panel carries an OHLC readout for the candle in view',
              !!ohlcEl && /O\s*357\d/.test(ohlcEl.textContent) && /C\s*357\d/.test(ohlcEl.textContent),
              ohlcEl && ohlcEl.textContent);
            ok('the two charts are separated by a draggable divider', !!doc.querySelector('.splitter'));
            ok('the footprint marks the stacked imbalance with its level count',
              drawn.includes('S2'), drawn.filter((t) => /^S\d/.test(t)));
            ok('the footprint marks absorption where size met no progress',
              drawn.some((t) => /^ABS\s/.test(t)), drawn.filter((t) => /ABS/.test(t)));
            ok('the legend names both marks',
              /absorption/i.test(doc.querySelector('.legend').textContent)
              && /stacked imbalance/i.test(doc.querySelector('.legend').textContent));
            ok('the workspace is told to fit the window rather than overflow it',
              /\.dx\{[^}]*height:100dvh/.test(css.replace(/\s+/g, ''))
              && /\.work\{[^}]*min-height:0/.test(css.replace(/\s+/g, '')));
            const footCanvas = doc.querySelector('.footprintpanel canvas');
            const marksBtn = Array.from(doc.querySelectorAll('.toolbar .icobtn'))
              .find((b) => /marks/i.test(b.textContent));
            const rec0 = (footCanvas.__rec || []).length;
            marksBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
            setTimeout(() => {
              const afterMarks = (footCanvas.__rec || []).slice(rec0)
                .filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
              ok('the marks can be switched off without losing the footprint',
                !afterMarks.some((t) => /^ABS/.test(t)) && afterMarks.some((t) => /^357\d\.\d\d$/.test(t)),
                afterMarks.slice(0, 6));
            }, 90);
            const tb = (doc.querySelector('.toolbar') || {}).textContent || '';
            ok('every timeframe the archive can build is offered, and the daily one too',
              /1D/.test(tb) && !/1W/.test(tb), tb.slice(0, 120));

            const fitBtn = Array.from(doc.querySelectorAll('.footprintpanel .p-head button'))
              .find((b) => /^fit$/i.test(b.textContent.trim()));
            ok('the footprint offers a one-click fit for the price range', !!fitBtn);
            const fitRec0 = (footCanvas.__rec || []).length;
            fitBtn.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
            setTimeout(() => {
              const recs = (footCanvas.__rec || []).slice(fitRec0)
                .filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
              ok('fit redraws the tape and keeps every price level on it',
                /\bon\b/.test(fitBtn.className) && recs.filter((t) => /^357\d\.\d\d$/.test(t)).length >= 5,
                recs.slice(0, 6));
              ok('the footprint says how to move it',
                /drag to pan/.test(doc.querySelector('.legend').textContent));
            }, 90);

            const w5 = boot({ ...frame, feed: { status: 'live', connected: true, age: 0.4, stale: false,
              price: 3571.32, bid: null, ask: null, spread: null, error: '' } });
            setTimeout(() => {
              const t5 = (w5.document.body.textContent || '').replace(/\s+/g, ' ');
              ok('a wire with no bid or ask shows no quote rather than a made-up one',
                /bid—/.test(t5) && /ask—/.test(t5) && /spr—/.test(t5), t5.slice(0, 160));
              const w5Text = Array.from(w5.document.querySelectorAll('canvas'))
                .flatMap((c) => (c.__rec || []))
                .filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
              ok('and its chart draws no bid or ask line for it',
                w5Text.length > 0 && !w5Text.some((t) => /BID|ASK/.test(t)),
                w5Text.filter((t) => /BID|ASK/.test(t)));

              // a wider frame, so a zoom has room to show up in the candle count
              const many = [];
              for (let i = 0; i < 30; i += 1) {
                many.push(bar(1795700000 + i * 60, i % 2 ? 2 : -2,
                  [[3571.10 + (i % 3) * 0.05, 2, 1, 0], [3571.05 + (i % 3) * 0.05, 1, 2, 0]]));
              }
              const w6 = boot({ ...frame, bars: many, cvd: many.map((_, i) => i) });
              setTimeout(() => {
                const head = (w) => ((w.document.querySelector('.footprintpanel .p-head') || {}).textContent || '');
                const before = (head(w6).match(/(\d+) candles/) || [])[1];
                const pv = w6.document.querySelector('.pricepanel canvas');
                pv.dispatchEvent(new w6.WheelEvent('wheel', { deltaY: -200, bubbles: true, cancelable: true }));
                setTimeout(() => {
                  const after = (head(w6).match(/(\d+) candles/) || [])[1];
                  ok('zooming the price chart zooms the footprint with it — one shared view',
                    before && after && Number(after) < Number(before), before + ' -> ' + after);
                  ok('the footprint was drawn from the same window, not its own',
                    Number(after) > 1, after);

                  click(w6, '.right .icobtn[aria-label="Settings"]');
                  setTimeout(() => {
                    const sheet = (w6.document.querySelector('.sheet') || {}).textContent || '';
                    ok('the settings sheet carries a market-data section',
                      /Market data/.test(sheet) && /Exness Trading API/.test(sheet));
                    ok('it names the volume type and the classification, not just a number',
                      /counted quotes/i.test(sheet) && /estimated · tick rule/.test(sheet));
                    ok('it reports the frames it refused, with a reason for each',
                      /1,284/.test(sheet) && /3 dup/.test(sheet) && /2 bad/.test(sheet)
                      && /1 late/.test(sheet), sheet.slice(0, 200));
                    ok('and offers a reconnect', /Reconnect the feed/.test(sheet));
                    ok('the chart options include the grid and the candle scheme',
                      /Price grid/.test(sheet) && /Candle colours/.test(sheet)
                      && /POC \/ value area lines/.test(sheet));
                    ok('the settings sheet carries the candle indicator, with its own switches',
                      /Candle indicator/.test(sheet) && /Liquidity footprints/.test(sheet)
                      && /Pivot length/.test(sheet) && /Pressure panel/.test(sheet));
                    ok('and says a pivot only paints once it has bars to its right',
                      /bars exist to its right/.test(sheet), sheet.slice(-260));

                  ok('the mobile bottom navigation exists',
                    !!bn && ['Price', 'Footprint', 'Delta', 'Profile', 'Menu']
                      .every((l) => new RegExp(l, 'i').test(bn.textContent || '')), bn && bn.textContent);

                  ok('the stylesheet carries the responsive rules', /@media \(max-width:820px\)/.test(css));

                    const w7 = boot(frame, { owner: true });
                    setTimeout(() => {
                      click(w7, '.mbtn[aria-label="Menu"]');
                      setTimeout(() => {
                        const sheet = (w7.document.querySelector('.sheet') || {}).textContent || '';
                        ok('the drawer carries the send-signal form for the owner',
                          /Send signal/i.test(sheet) && /Publish and notify phones/.test(sheet), sheet.slice(0, 160));
                        const entryEl = w7.document.querySelector('.sigf input[aria-label="Entry price"]');
                        ok('the entry is already on the live price the chart shows',
                          !!entryEl && entryEl.value === '3571.32', entryEl && entryEl.value);
                        ok('no stop yet means the button says why it will not send',
                          /A signal needs its stop/.test(sheet) && !w7.document.querySelector('.siggo').disabled === false
                          , sheet.slice(0, 120));
                        const setV = (el, v) => {
                          const d = Object.getOwnPropertyDescriptor(w7.HTMLInputElement.prototype, 'value');
                          d.set.call(el, v);
                          el.dispatchEvent(new w7.Event('input', { bubbles: true }));
                        };
                        setV(w7.document.querySelector('.sigf input[aria-label="Stop loss"]'), '3568.00');
                        setTimeout(() => {
                          const go = w7.document.querySelector('.siggo');
                          ok('a buy entry with a stop below it arms the button', !!go && !go.disabled,
                            go && go.disabled);
                          click(w7, '.siggo');
                          setTimeout(() => {
                            const sent = (w7.__posts || [])[0];
                            ok('publishing posts the signal to the server', !!sent && sent.side === 'BUY');
                            ok('the card carries the entry price the owner saw, not a guess',
                              !!sent && sent.entry === 3571.32 && sent.sl === 3568, sent);
                            const after = (w7.document.querySelector('.sheet') || {}).textContent || '';
                            ok('and the drawer says how many phones it reached',
                              /Card sent to 2 phones/.test(after), after.slice(-200));
                            ok('the published signal is listed under the form',
                              /BUY/.test(after) && /entry/.test(after) && /3,571.32/.test(after));

                            const w8 = boot(frame, { owner: true, sigreply: () => ({ ok: true, status: 400,
                              json: async () => ({ detail: { error: 'a_buy_stop_sits_below_the_entry' } }) }) });
                            setTimeout(() => {
                              click(w8, '.mbtn[aria-label="Menu"]');
                              setTimeout(() => {
                                const setV8 = (el, v) => {
                                  const d = Object.getOwnPropertyDescriptor(w8.HTMLInputElement.prototype, 'value');
                                  d.set.call(el, v);
                                  el.dispatchEvent(new w8.Event('input', { bubbles: true }));
                                };
                                setV8(w8.document.querySelector('.sigf input[aria-label="Stop loss"]'), '3590.00');
                                setTimeout(() => {
                                  const go8 = w8.document.querySelector('.siggo');
                                  ok('a stop on the wrong side never arms the button', !!go8 && go8.disabled);
                                  const t8 = (w8.document.querySelector('.sheet') || {}).textContent || '';
                                  ok('and the rule is spelled out in the drawer',
                                    /A BUY stop sits below the entry/.test(t8), t8.slice(-160));
                                  ok('the signal form did not post anything it knew was wrong',
                                    (w8.__posts || []).length === 0);
                                  const wh = boot(frame, { hist: true });
                                  setTimeout(() => {
                                    const pv = wh.document.body.textContent || '';
                                    const wq = boot(frame, { hist: true, noquote: true });
                                    setTimeout(() => {
                                      ok('a dead feed never lets a stale close pass as the live price',
                                        /last close/.test(wq.document.body.textContent || ''),
                                        (wq.document.querySelector('.nav') || {}).textContent);
                                    }, 200);
                                    ok('the footer says how much of the chart is venue history',
                                      /4 venue candles \(no quote counts\)/.test(pv), pv.slice(-160));
                                    const rec = (wh.document.querySelector('.pricepanel canvas') || {}).__rec || [];
                                    const txt = rec.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
                                    ok('the chart marks where history stops and the counted tape starts',
                                      txt.some((t) => /venue history/.test(t)), txt.slice(0, 12));
                                    const foot = (wh.document.querySelector('.footprintpanel canvas') || {}).__rec || [];
                                    const ftxt = foot.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
                                    ok('the footprint names a venue column instead of printing a fake delta',
                                      ftxt.includes('hist'), ftxt.slice(0, 14));
                                    ok('and the venue columns print no delta at all',
                                      !ftxt.some((t) => /^\+0$/.test(t)));
                                  }, 220);
                                  const wm = boot(frame, { closed: true });
                                  setTimeout(() => {
                                    const pane = (wm.document.querySelector('.pricepanel') || {}).textContent || '';
                                    ok('an empty chart says the venue is closed, not just "no candles"',
                                      /market is closed/i.test(pane), pane.slice(0, 120));
                                    ok('and it says when the session reopens', /22:05/.test(pane)
                                      && /UTC/.test(pane), pane.slice(0, 200));
                                    ok('and says why there is no venue history either',
                                      /Venue history: venue fetch failed: Exness API is not configured/.test(pane),
                                      pane.slice(0, 240));
                                    ok('and warns there is nothing to count until then',
                                      /no session, no quotes, no candles/i.test(pane), pane.slice(0, 200));
                                    ok('nothing is plotted when nothing was received',
                                      !wm.document.querySelector('.pricepanel canvas')
                                      || (wm.document.querySelector('.pricepanel canvas').__rec || []).length === 0);
                                  }, 220);
                                  const wc = boot(frame, { owner: true, chatreply: (b) => (b.text.indexOf('buy') === 0
                                    ? { ok: true, intent: 'draft', tone: 'ok', can_publish: true, chips: [],
                                      reply: 'BUY XAUUSD · entry 3,571.00 · stop 3,568.00',
                                      draft: { side: 'BUY', entry: 3571, sl: 3568, tp1: null, tp2: null, tp3: null } }
                                    : { ok: true, intent: 'price', tone: 'ok', chips: ['price', 'signal'],
                                      reply: 'XAUUSD 3,571.32 · bid 3,571.27 / ask 3,571.37 · 0.4 s old' }) });
                                  setTimeout(() => {
                                    click(wc, '.askbtn');
                                    setTimeout(() => {
                                      const box = wc.document.querySelector('.chat');
                                      ok('the desk chat opens from the header', !!box);
                                      const t0 = (box || {}).textContent || '';
                                      ok('it says what it will answer and what it will not',
                                        /the last signal, or the order flow/.test(t0)
                                        && /will not invent a number/.test(t0), t0.slice(0, 160));
                                      ok('it offers the questions as chips',
                                        !!wc.document.querySelector('.chat .chip'));
                                      ok('the input starts empty and the send button is off',
                                        wc.document.querySelector('.chat-in input').value === ''
                                        && wc.document.querySelector('.chat-in button').disabled);
                                      click(wc, '.chat .chip');
                                      setTimeout(() => {
                                        const asks = wc.__asks || [];
                                        ok('a chip asks the server, not the page', asks.length === 1
                                          && asks[0].text === 'price', asks);
                                        const bubbles = Array.from(wc.document.querySelectorAll('.bubble'))
                                          .map((b) => b.textContent).join(' | ');
                                        ok('the answer shows the quote the server sent, not a guess',
                                          /3,571\.32/.test(bubbles) && /bid 3,571\.27/.test(bubbles), bubbles);

                                        const inp = wc.document.querySelector('.chat-in input');
                                        const dsc = Object.getOwnPropertyDescriptor(wc.HTMLInputElement.prototype, 'value');
                                        dsc.set.call(inp, 'buy 3571 stop 3568');
                                        inp.dispatchEvent(new wc.Event('input', { bubbles: true }));
                                        setTimeout(() => {
                                          wc.document.querySelector('.chat-in')
                                            .dispatchEvent(new wc.Event('submit', { bubbles: true, cancelable: true }));
                                          setTimeout(() => {
                                            const pubs = wc.document.querySelectorAll('.chat .pub');
                                            ok('a trade written in chat comes back with one button to publish it',
                                              pubs.length === 1, pubs.length);
                                            ok('and the reply reads the trade back with its entry',
                                              /entry 3,571\.00/.test((wc.document.querySelector('.chat') || {}).textContent || ''));
                                            if (pubs[0]) click(wc, '.chat .pub');
                                            setTimeout(() => {
                                              const sent = (wc.__posts || [])[0];
                                              ok('publishing from chat uses the same endpoint as the drawer',
                                                !!sent && sent.side === 'BUY' && sent.entry === 3571 && sent.sl === 3568, sent);
                                              const after = (wc.document.querySelector('.chat') || {}).textContent || '';
                                              ok('and the chat says how many phones it reached',
                                                /went to 2 phones/.test(after), after.slice(-160));
                                              console.log('');
                                              console.log(pass + ' passed, ' + fail + ' failed' + (fail ? '' : ' — TERMINAL SMOKE PASSED'));
                                              process.exit(fail ? 1 : 0);
                                            }, 150);
                                          }, 150);
                                        }, 140);
                                      }, 150);
                                    }, 160);
                                  }, 200);
                                }, 140);
                              }, 150);
                            }, 160);
                          }, 140);
                        }, 120);
                      }, 160);
                    }, 200);
                  }, 120);
                }, 150);
              }, 150);
            }, 150);
          }, 200);
        }, 220);
      }, 120);
    }, 80);
  }, 80);
}, 240);
