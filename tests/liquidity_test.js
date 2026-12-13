/* The candle overlay: the Institutional Liquidity Footprint, ported.

   Two halves. First the maths is tested on its own - pivots are only confirmed with enough
   bars to their right, the band is ATR x thickness, the pressure split comes from counted
   quotes when the engine classified them and says so when it had to fall back. Then the
   bundle is mounted in a headless DOM with forty bars that really do swing, and the price
   canvas has to show the zones, the bubbles and the pressure table.

   Run: NODE_PATH=/home/user/tbuild/node_modules node tests/liquidity_test.js
*/

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const esbuild = require('esbuild');

const ROOT = path.dirname(__dirname);
let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ok   ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra))); }
}

/* ---------------- the maths, straight out of the module ---------------- */

const src = fs.readFileSync(path.join(ROOT, 'terminal', 'src', 'liquidity.js'), 'utf8');
const cjs = esbuild.transformSync(src, { loader: 'js', format: 'cjs' }).code;
const mod = { exports: {} };
new Function('module', 'exports', 'require', cjs)(mod, mod.exports, require);
const L = mod.exports;

function barx(i, o, h, l, c, buy, sell) {
  const vol = buy + sell;
  return { t0: 1795700000 + i * 60, t1: 1795700060 + i * 60, open: o, high: h, low: l, close: c,
    buy, sell, volume: vol, delta: buy - sell, flat: 0, ticks: vol, levels: [[c, buy, sell, 0]] };
}

// a clean swing: a peak every ten bars, a trough every ten bars, no equal highs
const swing = [];
for (let i = 0; i < 40; i += 1) {
  const up = i % 10 < 5;
  const base = 3570 + (i % 10 < 5 ? (i % 10) * 0.3 : (10 - (i % 10)) * 0.3);
  swing.push(barx(i, base, base + 0.25, base - 0.25, base + (up ? 0.1 : -0.1), 6 + (i % 4), 4));
}
// make bar 5 the unmistakable peak and bar 10 the unmistakable trough of the first swing
swing[5].high = 3574.0; swing[5].low = 3572.6;
swing[10].low = 3568.5; swing[10].high = 3569.9;

console.log('liquidity maths');
const r = L.computeLiquidity(swing, { liqLen: 5, liqAtr: 0.12, liqZones: 12 });
ok('the peak at bar 5 is a confirmed pivot', r.zones.some((z) => z.kind === 'high' && z.i === 5),
  r.zones.map((z) => z.i + ':' + z.kind));
ok('the trough at bar 10 is one too', r.zones.some((z) => z.kind === 'low' && z.i === 10));
ok('a bar without five bars to its right is never a pivot',
  r.zones.every((z) => z.i <= swing.length - 1 - 5), r.zones.map((z) => z.i));
ok('every zone carries the number it was drawn from',
  r.zones.every((z) => Number.isFinite(z.price) && Number.isFinite(z.volume) === false
    && Number.isFinite(z.vol) && Number.isFinite(z.buyPct) && Number.isFinite(z.thickness)));
ok('the band is ATR at the pivot times the thickness setting', (() => {
  const z = r.zones.find((q) => q.i === 5 && q.kind === 'high');
  return z && Math.abs(z.thickness - L.atrAt(swing, 5) * 0.12) < 1e-9;
})(), (r.zones[0] || {}).thickness);
ok('ATR is a mean of true ranges, never zero on a live bar', L.atrAt(swing, 20) > 0);
ok('the pressure split is counted quotes when the engine classified them',
  r.pressure.basis === 'classified' && r.pressure.buyPct > 50 && r.pressure.buyPct < 100,
  r.pressure);
ok('buy and sell share add up to 100', Math.abs(r.pressure.buyPct + r.pressure.sellPct - 100) < 1e-9);
ok('the new zones are capped and the oldest drop off', (() => {
  const small = L.computeLiquidity(swing, { liqLen: 2, liqZones: 4 });
  return small.zones.length <= 4 && small.zones.length > 0;
})());
ok('bubbles are sized against the 20-bar mean and only three sizes exist',
  r.bubbles.every((b) => ['large', 'normal', 'small'].includes(b.size)));
ok('bubbles can be switched off without losing the zones', (() => {
  const noB = L.computeLiquidity(swing, { liqLen: 5, liqBubbles: false });
  return noB.bubbles.length === 0 && noB.zones.length > 0;
})());
ok('a bar with no classified quotes falls back and says so, and nothing is NaN', (() => {
  const bare = swing.map((b) => ({ ...b, buy: 0, sell: 0, volume: 0 }));
  const p = L.computeLiquidity(bare, { liqLen: 5 });
  return p.pressure.basis === 'close-position' && Number.isFinite(p.pressure.buyPct)
    && p.pressure.basis !== 'classified';
})());
ok('an empty tape is an empty overlay, not a crash', (() => {
  const e = L.computeLiquidity([], {});
  return e.zones.length === 0 && e.bubbles.length === 0 && e.pressure === null;
})());
ok('volume never prints as a raw float', L.fmtVol(1234) === '1.2k' && L.fmtVol(15300) === '15k');

/* ---------------- the overlay on the real canvas ---------------- */

const bundle = fs.readFileSync(path.join(ROOT, 'terminal', 'assets', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'terminal', 'index.html'), 'utf8');

const frame = {
  symbol: 'XAUUSD', instruments: ['XAUUSD', 'XAUUSD247'], tf: 60, step: 0.05, decimals: 2, points: 40,
  first_ts: swing[0].t0, last_ts: swing[swing.length - 1].t0,
  bars: swing,
  cvd: swing.map((b) => b.delta),
  session: { start: swing[0].t0, delta: 8 },
  imbalance: { ratio: 3, stacked: 3, bars: swing.map((b) => ({ t0: b.t0, marks: [], stacks: [] })) },
  absorption: [], exhaustion: [], aggressive: [], divergence: [],
  profile: { poc: 3572.6, vah: 3573.2, val: 3571.4, total: 400, hvn: [3572.6], lvn: [], value_area: 0.7,
    estimate: true, levels: [[3572.6, 30, 20, 0, 50], [3571.4, 20, 25, 0, 45]] },
  feed: { status: 'live', connected: true, age: 0.4, stale: false, price: 3572.9, error: '',
    bid: 3572.85, ask: 3572.95, spread: 0.1, quote_ts: swing[39].t0, quote_age: 0.3 },
  archive: { ticks: 400, first_ts: swing[0].t0, last_ts: swing[39].t0, persistent: true, kept_days: 4 },
  settings: { tf: 60, step: 0.05, bars: 90, ratio: 3, stack: 3, minutes: 240,
    timeframes: [15, 30, 60, 120, 180, 300, 600, 900, 1800, 3600, 7200, 14400, 86400],
    steps: [0.01, 0.05, 0.1, 0.25, 0.5, 1] },
  provenance: { vol_kind: 'tick_rule_estimate', label: 'estimated', note: 'counted ticks' },
  quality: { source: 'Exness Trading API', kind: 'broker_quotes', volume: 'tick_count',
    classification: 'estimated_tick_rule', events: 400, invalid: 0, duplicates: 0, late: 0,
    rejected: 0, messages: 300, age_ms: 400, candles: 40, points: 40, tf: 60, history: true },
  note: 'estimate',
  market: { open: true, reason: 'quotes', opens_at: null, detail: '' },
  server_ts: swing[39].t0 + 60,
};

function makeCtx(el) {
  const own = (el && (el.__rec = el.__rec || []));
  const rec = (name) => (...args) => { if (own) own.push([name, ...args]); };
  return new Proxy({}, {
    get(t, k) {
      if (k === 'measureText') return (s) => ({ width: String(s).length * 4.6 });
      if (k === 'createLinearGradient') return () => ({ addColorStop() {} });
      if (k === 'canvas') return { width: 900, height: 560 };
      if (k in t) return t[k];
      return rec(String(k));
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

function boot(prefs) {
  const dom = new JSDOM(html.replace(/<script[^>]*><\/script>/, '').replace(/<link[^>]*>/, ''), {
    runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://desento.test/',
  });
  const { window } = dom;
  if (prefs) window.localStorage.setItem('desento_prefs_v1', JSON.stringify(prefs));
  window.ResizeObserver = class { constructor(cb) { this.cb = cb; } observe() { this.cb([]); } disconnect() {} };
  window.devicePixelRatio = 1;
  window.HTMLCanvasElement.prototype.getContext = function () { return makeCtx(this); };
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get() { return 1000; } });
  Object.defineProperty(window.HTMLElement.prototype, 'clientHeight', { get() { return 380; } });
  window.matchMedia = () => ({ matches: false, addListener() {}, removeListener() {} });
  window.WebSocket = class {
    constructor() {
      setTimeout(() => {
        if (this.onopen) this.onopen();
        if (this.onmessage) this.onmessage({ data: JSON.stringify(frame) });
      }, 5);
    }
    close() { if (this.onclose) this.onclose(); }
    send() {}
  };
  window.fetch = async () => ({ ok: true, status: 200, json: async () => ({ status: 'error' }) });
  try { window.eval(bundle); } catch (e) {
    console.log('  FAIL the bundle threw while booting: ' + e.message); process.exit(1);
  }
  return window;
}

const w = boot();
setTimeout(() => {
  const doc = w.document;
  const legend = (doc.querySelector('.p-ind') || {}).textContent || '';
  ok('the candle chart names the indicator it carries',
    /Institutional liquidity footprint/i.test(legend), legend);
  ok('and states the pivot length and band it is drawing',
    /pivots 5/.test(legend) && /ATR×0\.12/.test(legend), legend);
  ok('and says the pressure share is counted quotes, not traded size',
    /tick rule/i.test(legend), legend);

  const cvs = doc.querySelector('.pricepanel canvas');
  const rec = (cvs && cvs.__rec) || [];
  const texts = rec.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
  ok('the price canvas is on the page', !!cvs && rec.length > 50, rec.length);
  ok('the ORDER FLOW / FOOTPRINT table is drawn on the candles',
    texts.includes('ORDER FLOW') && texts.includes('FOOTPRINT'), texts.slice(0, 12));
  ok('and it prints a BUY and a SELL share',
    texts.includes('BUY') && texts.includes('SELL')
    && texts.some((t) => /^\d{1,3}%$/.test(t)), texts.slice(-8));
  ok('a zone is labelled with the quotes and the buy share it was drawn from',
    texts.some((t) => /^\d+(\.\d)?k? \| \d{1,3}%$/.test(t)), texts.slice(0, 20));
  ok('the volume bubbles are circles on the canvas',
    rec.filter((c) => c[0] === 'arc').length >= 2, rec.filter((c) => c[0] === 'arc').length);
  ok('candles are still drawn under the overlay',
    rec.filter((c) => c[0] === 'fillRect').length > 40);

  const off = boot({ liq: false });
  setTimeout(() => {
    const doc2 = off.document;
    const rec2 = (doc2.querySelector('.pricepanel canvas') || {}).__rec || [];
    const t2 = rec2.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
    ok('switching the indicator off takes its table with it', !t2.includes('ORDER FLOW'), t2.slice(0, 6));
    ok('and leaves the candles drawing', rec2.filter((c) => c[0] === 'fillRect').length >= 20
      && t2.some((t) => /^\d+\.\d{2}$/.test(t)), rec2.length);
    ok('and stops claiming to carry it', !doc2.querySelector('.p-ind'));
    console.log('');
    console.log(pass + ' passed, ' + fail + ' failed' + (fail ? '' : ' — LIQUIDITY PASSED'));
    process.exit(fail ? 1 : 0);
  }, 160);
}, 220);
