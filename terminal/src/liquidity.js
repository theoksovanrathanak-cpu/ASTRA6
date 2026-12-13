/* Institutional liquidity overlay for the candle chart.

   A port of the "Institutional Liquidity Footprint" Pine indicator, kept to the parts the
   desk can actually stand behind:

     - confirmed swing pivots (left/right = pivot length), which is what Pine's ta.pivothigh
       and ta.pivotlow test;
     - a band of ATR x thickness around each pivot, drawn from the pivot bar to the right
       edge, as Pine's box with extend.right does;
     - a volume bubble at each pivot, sized by that candle's volume against its 20-bar mean;
     - the ORDER FLOW / FOOTPRINT pressure table.

   One deliberate difference from the Pine source. Pine has no traded volume to split, so it
   derives buy/sell pressure from where the close sits inside the bar (close-low)/range. This
   engine counts quotes and books each one to the bid or the ask by the tick rule, so the
   split here is the same one the footprint draws - a measured count, not a proxy. Where a
   bar carries no classified quotes the fallback is the close-position formula, and the
   result says which basis it used. Neither is traded size, and neither is called it.

   Nothing is invented: no pivot, no level, no volume. A bar that has not yet printed enough
   bars to its right is not a confirmed pivot, so the newest bars never paint a zone that
   could still change. */

export const LIQ_DEFAULTS = {
  liq: true,        // draw the overlay at all
  liqLen: 5,        // pivot length, both sides
  liqAtr: 0.12,     // zone half-thickness, as a multiple of ATR
  liqZones: 12,     // zones kept on screen (Pine's maxZones)
  liqBubbles: true, // volume bubbles at the pivots
  liqPanel: true,   // the pressure table
  liqBubble: 1.5,   // volume ratio that counts as a large bubble
};

const VOL = 20;     // the mean the bubble ratio is measured against (Pine: sma(volume, 20))
const ATR_N = 14;   // Pine's default ATR length

export function trueRange(b, prev) {
  const hl = b.high - b.low;
  if (!prev) return hl;
  return Math.max(hl, Math.abs(b.high - prev.close), Math.abs(b.low - prev.close));
}

export function atrAt(bars, i, len = ATR_N) {
  if (!bars || !bars.length || i < 0) return null;
  const from = Math.max(0, i - len + 1);
  let sum = 0, n = 0;
  for (let k = from; k <= i; k += 1) {
    sum += trueRange(bars[k], k > 0 ? bars[k - 1] : null);
    n += 1;
  }
  return n ? sum / n : null;
}

function meanVolume(bars, i, n = VOL) {
  const from = Math.max(0, i - n + 1);
  let sum = 0, c = 0;
  for (let k = from; k <= i; k += 1) { sum += Number(bars[k].volume) || 0; c += 1; }
  return c ? sum / c : 0;
}

/* the bar's own split: counted quotes when the engine classified them, the close-position
   proportion when it did not. The basis travels with the number so the page can say it. */
export function pressureOf(b) {
  const buy = Number(b && b.buy) || 0;
  const sell = Number(b && b.sell) || 0;
  const total = buy + sell;
  if (total > 0) return { buyPct: (buy / total) * 100, buy, sell, basis: 'classified' };
  const range = Math.max((b && b.high) - (b && b.low), 1e-9);
  return { buyPct: (100 * ((b.close - b.low) / range)), buy: 0, sell: 0, basis: 'close-position' };
}

/* a pivot at i is only a pivot once `len` bars exist after it - before that the same bar
   could still be overtaken, and painting it would repaint. */
function pivotAt(bars, i, len, kind) {
  if (i - len < 0 || i + len > bars.length - 1) return false;
  const v = kind === 'high' ? bars[i].high : bars[i].low;
  for (let k = i - len; k <= i + len; k += 1) {
    if (k === i) continue;
    const o = kind === 'high' ? bars[k].high : bars[k].low;
    if (kind === 'high' ? o >= v : o <= v) return false;
  }
  return true;
}

export function computeLiquidity(bars, opts = {}) {
  const o = { ...LIQ_DEFAULTS, ...opts };
  const len = Math.max(2, Math.min(20, Math.round(Number(o.liqLen) || 5)));
  const mult = Number(o.liqAtr);
  const thick = Number.isFinite(mult) ? Math.max(0.02, Math.min(1, mult)) : 0.12;
  const capZones = Math.max(2, Math.min(30, Math.round(Number(o.liqZones) || 12)));
  const capBub = Math.max(5, Math.min(80, Math.round(Number(o.liqMaxBubbles) || 35)));
  const bubbleMult = Number.isFinite(Number(o.liqBubble)) ? Number(o.liqBubble) : 1.5;

  const out = { zones: [], bubbles: [], pressure: null, atr: null, len, thickness: thick };
  if (!bars || !bars.length) return out;

  const last = bars.length - 1;
  for (let i = 0; i <= last; i += 1) {
    ['high', 'low'].forEach((kind) => {
      if (!pivotAt(bars, i, len, kind)) return;
      const b = bars[i];
      const price = kind === 'high' ? b.high : b.low;
      const a = atrAt(bars, i, ATR_N);
      const vol = Number(b.volume) || 0;
      const avg = meanVolume(bars, i, VOL);
      const p = pressureOf(b);
      out.zones.push({
        i, kind, price, atr: a,
        thickness: a == null ? 0 : a * thick,
        vol, buyPct: p.buyPct, basis: p.basis,
        ratio: avg > 0 ? vol / avg : 0,
        bull: b.close >= b.open,
      });
      if (o.liqBubbles) {
        const ratio = avg > 0 ? vol / avg : 0;
        out.bubbles.push({
          i, kind, price, vol, ratio,
          bull: b.close >= b.open,
          size: ratio >= bubbleMult * 1.5 ? 'large' : ratio >= bubbleMult ? 'normal' : 'small',
        });
      }
    });
  }

  // newest first out of the loop, oldest last: keep the newest slice, then restore time order
  out.zones = out.zones.slice(-capZones);
  out.bubbles = out.bubbles.slice(-capBub);

  // the pressure table reads the bars the chart is showing, like Pine's last-bar table
  let buy = 0, sell = 0, classified = 0, fallback = 0, counted = 0;
  for (let i = 0; i <= last; i += 1) {
    const p = pressureOf(bars[i]);
    const v = Number(bars[i].volume) || 0;
    counted += v;
    if (p.basis === 'classified') { buy += p.buy; sell += p.sell; classified += 1; }
    else { buy += v * (p.buyPct / 100); sell += v * (1 - p.buyPct / 100); fallback += 1; }
  }
  const total = buy + sell;
  out.pressure = {
    buyPct: total > 0 ? (buy / total) * 100 : 50,
    sellPct: total > 0 ? (sell / total) * 100 : 50,
    buy, sell, total: counted,
    basis: fallback === 0 ? 'classified' : classified === 0 ? 'close-position' : 'mixed',
  };
  out.atr = atrAt(bars, last, ATR_N);
  return out;
}

export const fmtVol = (v) => {
  const n = Number(v) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k';
  return String(Math.round(n));
};
