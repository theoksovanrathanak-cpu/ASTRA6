"""History for the candle chart, so a restart does not leave the tape blind.

The terminal's own tape only knows the quotes it counted since this process started. On
the free plan there is no disk, so a redeploy or a sleep wipes it: the chart opens empty
and a footprint has nothing to show until the venue prints again.

This module asks the *venue* for candles instead - the same series the site already
serves at /api/gocharting/udf/history (xaus.com OHLCV, Yahoo GC=F futures, Coinbase for
BTC). Those bars are real traded prices, but they carry no quote counts and no bid/ask
split, which is exactly what the footprint is made of. So they are marked `hist` and kept
to the left of the counted tape: the price chart can draw them, the footprint says it has
nothing to count there, and nothing anywhere pretends they are order flow.

Two rules the code keeps:

  * a bar is only history if it closed before the first live bar - the join is never
    allowed to overlap, so a live column can never be quietly replaced by a venue candle;
  * a bar the venue has not finished is dropped, because a half-formed candle is not a
    candle. The newest bar on the chart is always the one the tape is still counting.
"""

import time

# terminal timeframe -> (venue granularity, how many of those make one terminal bar)
# terminal timeframe -> (Exness timeframe name, how many of those make one terminal bar).
# These are the Trader API's own enum values; a frame the venue does not publish is folded
# from the next finer one instead of being approximated.
GRAN = {
    15: ("S15", 1), 30: ("S15", 2),
    60: ("M1", 1), 120: ("M1", 2), 180: ("M1", 3),
    300: ("M5", 1), 600: ("M5", 2),
    900: ("M15", 1), 1800: ("M15", 2),
    3600: ("H1", 1), 7200: ("H1", 2), 14400: ("H4", 1),
    86400: ("D1", 1),
}

CACHE = {}
CACHE_TTL = 45.0        # seconds; the venue candles do not change faster than this


def supported(tf):
    return int(tf) in GRAN


def _empty(tf, why):
    return {"bars": [], "source": None, "kind": "venue_candles", "tf": int(tf),
            "reason": why, "real": True}


def _agg(rows, tf, factor):
    """Fold venue candles into the terminal's timeframe. Only completed groups survive."""
    out = []
    bucket = {}
    for r in rows:
        try:
            t = int(r["time"]) if "time" in r else int(r["t"])
            o, h, l, c = float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])
            v = float(r.get("volume") or 0)
        except (KeyError, TypeError, ValueError):
            continue
        t0 = (t // tf) * tf
        b = bucket.get(t0)
        if b is None:
            bucket[t0] = {"t0": t0, "open": o, "high": h, "low": l, "close": c,
                          "volume": v, "n": 1, "complete": bool(r.get("complete", True))}
        else:
            b["high"] = max(b["high"], h)
            b["low"] = min(b["low"], l)
            b["close"] = c
            b["volume"] += v
            b["n"] += 1
            b["complete"] = b["complete"] and bool(r.get("complete", True))
    for t0 in sorted(bucket):
        b = bucket[t0]
        out.append(b)
    return out


def compose(rows, tf, source, now=None, drop_open=True):
    """Venue rows -> the exact bar shape the tape snapshot uses, with every hole marked."""
    now = int(now or time.time())
    tf = int(tf)
    bars = []
    for b in rows:
        if b["n"] < GRAN.get(tf, (None, 1))[1]:
            continue                      # a group the venue only half filled
        if drop_open and not b["complete"]:
            continue                      # still forming at the venue
        if b["t0"] + tf > now:
            continue                      # that window has not closed yet
        bars.append({
            "t0": b["t0"], "t1": b["t0"] + tf,
            "open": round(b["open"], 2), "high": round(b["high"], 2),
            "low": round(b["low"], 2), "close": round(b["close"], 2),
            "buy": 0, "sell": 0, "flat": 0, "ticks": 0, "delta": 0,
            "volume": round(b["volume"], 2), "levels": [],
            "estimated": False, "hist": True, "vol_src": "venue",
        })
    return {"bars": bars, "source": source, "kind": "venue_candles",
            "tf": tf, "real": True,
            "note": "venue OHLC, no quote counts and no bid/ask split"}


def history(sym, tf, count, fetch, before=None, now=None):
    """`count` venue bars, oldest first, all of them strictly older than `before`."""
    tf = int(tf)
    if tf not in GRAN:
        return _empty(tf, "no venue granularity for this timeframe")
    count = max(0, min(1000, int(count)))
    if count == 0:
        return _empty(tf, "nothing needed")
    gran, factor = GRAN[tf]
    # the fetcher is part of the key: a different source is a different answer
    src = (getattr(fetch, "source_name", None)
           or getattr(fetch, "__qualname__", None) or getattr(fetch, "__name__", "fetch"))
    key = (str(sym).upper(), tf, count, int(before or 0), src)
    hit = CACHE.get(key)
    if hit and time.time() - hit[0] < CACHE_TTL:
        return hit[1]
    need = min(1000, (count + 3) * factor)
    now_t = int(now or time.time())
    try:
        rows, source = fetch(sym, gran, need)
    except Exception as e:
        out = _empty(tf, "venue fetch failed: %s" % str(e)[:80])
        CACHE[key] = (time.time(), out)
        return out
    if not rows:
        out = _empty(tf, "the venue returned no candles")
        CACHE[key] = (time.time(), out)
        return out
    made = compose(_agg(rows, tf, factor), tf, source, now=now_t)
    bars = made["bars"]
    if before is not None:
        bars = [b for b in bars if b["t1"] <= int(before)]
    bars = bars[-count:] if count else []
    made["bars"] = bars
    if not bars:
        made["reason"] = "the venue has nothing older than the live tape"
    CACHE[key] = (time.time(), made)
    return made


def merge(live, hist_bars):
    """History to the left of the live tape, with the join checked rather than assumed."""
    live = list(live or [])
    hist = list(hist_bars or [])
    if not hist:
        return live, 0
    if not live:
        return hist, len(hist)
    first = live[0]["t0"]
    keep = [b for b in hist if b["t1"] <= first]
    return keep + live, len(keep)
