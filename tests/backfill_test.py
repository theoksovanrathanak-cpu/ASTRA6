"""History for the candle chart — real venue candles, joined honestly to the live tape.

The fetch is faked here on purpose: the point is not that a venue answered, it is that
what comes back is folded into the terminal's timeframe correctly, that a half-formed
candle never reaches the chart, that history is never drawn on top of a counted column,
and that every bar that came from the venue says so.

    python3 tests/backfill_test.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import backfill as B  # noqa: E402

PASS = FAIL = 0


def check(name, cond, extra=None):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("  PASS  " + name)
    else:
        FAIL += 1
        print("  FAIL  " + name + ("" if extra is None else "  " + repr(extra)))


T0 = 1797000000


def rows(n, tf=60, px=3570.0, complete=True, start=T0):
    """Minute candles that walk up by 0.1 each bar."""
    out = []
    for i in range(n):
        o = px + i * 0.1
        out.append({"time": start + i * tf, "open": o, "high": o + 0.4,
                    "low": o - 0.3, "close": o + 0.1, "volume": 10 + i % 3,
                    "complete": complete if i < n - 1 else complete and False})
    return out


def fetch_of(rs, source="test venue", tag="venue"):
    calls = []

    def f(sym, gran, count):
        calls.append((sym, gran, count))
        return list(rs), source
    f.calls = calls
    f.source_name = tag
    return f


print("timeframes the venue can actually serve")
check("a 1m chart is built from venue minutes", B.supported(60) and B.GRAN[60] == ("M1", 1))
check("a 4h chart is built from venue 4h bars", B.supported(14400))
check("a daily chart is served", B.supported(86400))
check("15s and 30s are served from the venue's 15-second bars",
      B.supported(15) and B.supported(30)
      and B.GRAN[15] == ("S15", 1) and B.GRAN[30] == ("S15", 2))
check("a timeframe the venue does not publish says so instead of guessing",
      "granularity" in B.history("XAUUSD", 45, 50, fetch_of(rows(10)))["reason"])

print("folding venue candles into the chart's timeframe")
got = B.history("XAUUSD", 300, 30, fetch_of(rows(120, 60)), now=T0 + 7200)
check("5m bars come back from minute candles", got["bars"] and all(
    b["t1"] - b["t0"] == 300 for b in got["bars"]), got.get("reason"))
check("the first 5m bar opens on the first minute and closes on the fifth",
      got["bars"][0]["open"] == 3570.0 and abs(got["bars"][0]["close"] - (3570.4 + 0.1)) < 1e-9,
      got["bars"][0])
check("highs and lows are the extremes of the window, volumes are summed",
      abs(got["bars"][0]["high"] - (3570.4 + 0.4)) < 1e-9
      and got["bars"][0]["volume"] == sum(10 + i % 3 for i in range(5)), got["bars"][0])
check("bars are in time order", [b["t0"] for b in got["bars"]] == sorted(b["t0"] for b in got["bars"]))
check("a 2m chart is folded from pairs, not rounded from 1m",
      all(b["t1"] - b["t0"] == 120 for b in B.history("XAUUSD", 120, 8, fetch_of(rows(60)), now=T0 + 7200)["bars"]))
check("a 2h chart is folded from hours",
      all(b["t1"] - b["t0"] == 7200 for b in
          B.history("XAUUSD", 7200, 4, fetch_of(rows(24, 3600)), now=T0 + 24 * 3600)["bars"]))

print("a candle is only a candle once it is finished")
one = B.history("XAUUSD", 60, 10, fetch_of(rows(20)), now=T0 + 3600)["bars"]
check("the bar still forming at the venue is dropped",
      all(b["t0"] + 60 <= T0 + 3600 for b in one) and max(b["t0"] for b in one) == T0 + 60 * 18, one[-1])
check("a window that has not closed yet is never drawn", all(b["t1"] <= T0 + 3600 for b in one))
mixed = rows(6)
got5 = B.history("XAUUSD", 300, 5, fetch_of(mixed), now=T0 + 7200)["bars"]
check("a group the venue only half filled is skipped",
      all(b["t0"] + 300 <= T0 + 6 * 60 for b in got5), got5)

print("nothing invented, everything marked")
b0 = one[0]
check("history bars carry the tape's own shape", set(b0.keys()) >= {
    "t0", "t1", "open", "high", "low", "close", "buy", "sell", "delta", "volume", "levels"})
check("they are marked as history", b0["hist"] is True)
check("they carry no bid/ask split and no levels", b0["buy"] == 0 and b0["sell"] == 0
      and b0["delta"] == 0 and b0["levels"] == [])
check("they are not called an order-flow estimate", b0["estimated"] is False
      and b0["vol_src"] == "venue")
check("the payload names its source", got["source"] == "test venue" and got["kind"] == "venue_candles")
check("and says in words what it cannot do",
      "no quote counts" in got["note"] and "bid/ask" in got["note"])

print("joining history to the live tape")
live = [{"t0": T0 + 6000, "t1": T0 + 6060, "open": 1, "high": 1, "low": 1, "close": 1,
         "buy": 3, "sell": 1, "delta": 2, "volume": 4, "levels": [[1, 3, 1, 0]]}]
merged, n = B.merge(live, one)
check("history goes to the left of the counted tape", merged[-1] is live[0] and n > 0)
check("a live column is never overwritten by a venue candle",
      all(b.get("hist") for b in merged[:-1]) and not merged[-1].get("hist"))
check("the join is checked, not assumed: an overlapping bar is dropped",
      B.merge(live, [dict(one[0], t0=T0 + 6000, t1=T0 + 6060)])[1] == 0)
check("history alone is a valid chart", B.merge([], one)[0] == one)
check("no history leaves the tape exactly as it was", B.merge(live, [])[0] is not live
      and B.merge(live, [])[0] == live)

print("when the venue says nothing")
bad = B.history("XAUUSD", 60, 10, lambda s, g, c: (_ for _ in ()).throw(RuntimeError("boom")), now=T0)
check("a failing fetch is an empty history with a reason, not an exception",
      bad["bars"] == [] and "fetch failed" in bad["reason"], bad.get("reason"))
none = B.history("XAUUSD", 60, 10, fetch_of([], tag="empty"), now=T0)
check("a venue with no candles is empty and says so",
      none["bars"] == [] and "no candles" in none["reason"], none.get("reason"))
check("asking for nothing costs nothing", B.history("XAUUSD", 60, 0, fetch_of(rows(5)))["bars"] == [])

print("\n%d passed, %d failed" % (PASS, FAIL))
sys.exit(1 if FAIL else 0)
