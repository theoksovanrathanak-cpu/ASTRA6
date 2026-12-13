"""Candles from the account's own Exness market data.

The request is signed exactly like the tick socket, so this is tested the same way: with
the network replaced by a fake that records the path it was handed. What matters is that
the path carries the account's instrument, the Trader API's timeframe enum, a `from` that
covers the bars asked for and a count - and that both response shapes the venue documents
(flat OHLC, and nested bid/ask) come back as the rows the chart folds.

    python3 tests/exness_candles_test.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import orderflow as O  # noqa: E402

PASS = FAIL = 0


def check(name, cond, extra=None):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("  PASS  " + name)
    else:
        FAIL += 1
        print("  FAIL  " + name + ("" if extra is None else "  " + repr(extra)))


FLAT = {"candles": [
    {"time": "2026-12-13T18:00:00Z", "open": 3737.7, "high": 3738.4, "low": 3737.1,
     "close": 3738.0, "volume": 12},
    {"time": "2026-12-13T18:01:00Z", "open": 3738.0, "high": 3739.1, "low": 3737.9,
     "close": 3738.8, "volume": 9},
]}
BOTH = {"candles": [
    {"time": "2026-12-13T18:00:00Z",
     "bid": {"open": 3737.6, "high": 3738.3, "low": 3737.0, "close": 3737.9},
     "ask": {"open": 3737.9, "high": 3738.6, "low": 3737.3, "close": 3738.2},
     "volume": 12},
]}


def with_fake(payload, ok_env=True):
    seen = {}

    def get(host, path):
        seen["host"] = host
        seen["path"] = path
        if isinstance(payload, Exception):
            raise payload
        return payload
    O.configured = lambda: ok_env
    O.access_point = lambda force=False: "https://ap-test.exness.test"
    O.resolve_symbol = lambda force=False: "XAUUSDm"
    return get, seen


print("the request the venue receives")
get, seen = with_fake(FLAT)
got = O.candles("XAUUSDm", "M1", 200, get=get)
check("a candle request comes back ok", got["ok"] is True and len(got["rows"]) == 2, got.get("error"))
check("it is signed against the account's own market-data route",
      seen["path"].startswith("/v1/market-data/accounts/") and "/candles?" in seen["path"], seen)
check("the instrument is the account's exact name", "instrument=XAUUSDm" in seen["path"], seen["path"])
check("the timeframe is the venue's own enum", "timeframe=M1" in seen["path"], seen["path"])
check("a from is always sent, as the API requires", "from=" in seen["path"], seen["path"])
check("the count asked for is the count sent", "count=200" in seen["path"], seen["path"])
check("bid prices are the default side", "price_type=bid" in seen["path"], seen["path"])
check("the source names the venue, instrument and side",
      "Exness" in got["source"] and "XAUUSDm" in got["source"] and "bid" in got["source"], got["source"])

print("what comes back")
r0 = got["rows"][0]
check("rows are in the shape the chart folds", set(r0) >= {"time", "open", "high", "low", "close", "volume"})
check("time is epoch seconds, parsed from the venue's ISO stamp",
      isinstance(r0["time"], int) and r0["time"] > 1_700_000_000, r0["time"])
check("the prices are the venue's, untouched", r0["open"] == 3737.7 and r0["close"] == 3738.0)
check("volume rides along", r0["volume"] == 12.0)
check("rows are sorted in time order", [x["time"] for x in got["rows"]] == sorted(x["time"] for x in got["rows"]))

get, seen = with_fake(BOTH)
both = O.candles("XAUUSDm", "M1", 5, price_type="both", get=get)
check("a both-sides response is read from its bid block by default",
      both["ok"] and both["rows"][0]["close"] == 3737.9, both)
get, seen = with_fake(BOTH)
ask = O.candles("XAUUSDm", "M1", 5, price_type="ask", get=get)
check("and from its ask block when the ask is asked for", ask["rows"][0]["close"] == 3738.2, ask["rows"][:1])

print("timeframe mapping")
for tf, want in (("S1", "S1"), ("S5", "S5"), ("S15", "S15"), ("M1", "M1"), ("M3", "M3"),
                 ("M5", "M5"), ("M15", "M15"), ("M30", "M30"), ("H1", "H1"),
                 ("H4", "H4"), ("D1", "D1"), ("W1", "W1")):
    get, seen = with_fake(FLAT)
    O.candles("XAUUSDm", tf, 10, get=get)
    check("the venue's %s timeframe is passed through" % tf, ("timeframe=" + want) in seen["path"], seen["path"])
get, seen = with_fake(FLAT)
bad = O.candles("XAUUSDm", "M7", 10, get=get)
check("a timeframe the venue does not publish is refused before any request",
      bad["ok"] is False and "unsupported timeframe" in bad["error"] and not seen, bad)

print("when the venue is not there")
get, seen = with_fake(FLAT, ok_env=False)
noconf = O.candles("XAUUSDm", "M1", 10, get=get)
check("no credentials means no request and a plain reason",
      noconf["ok"] is False and "not configured" in noconf["error"] and not seen, noconf)
get, seen = with_fake(RuntimeError("HTTP 430 from /v1/market-data"))
err = O.candles("XAUUSDm", "M1", 10, get=get)
check("a refused request is reported, not swallowed", err["ok"] is False
      and "HTTP 430" in err["error"], err.get("error"))
get, seen = with_fake({"candles": []})
empty = O.candles("XAUUSDm", "M1", 10, get=get)
check("an empty answer is an empty history with a reason",
      empty["ok"] is False and "no candles" in empty["error"], empty)
get, seen = with_fake({"candles": [{"time": "2026-12-13T18:00:00Z", "open": None}]})
junk = O.candles("XAUUSDm", "M1", 10, get=get)
check("a candle with no usable price is dropped rather than drawn as zero",
      junk["ok"] is False and junk["rows"] == [], junk)

print("the helper the chart asks through")
_M = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "main.py")).read()
check("the terminal's history is Exness market data, not a third-party chart feed",
      "OF.candles(sym, gran, count)" in _M and "fetch_candles(gran" not in _M.split("def _venue_candles")[1][:600])
check("a failed Exness fetch surfaces as a reason", "raise RuntimeError(got.get(\"error\")" in _M)

print("\n%d passed, %d failed" % (PASS, FAIL))
sys.exit(1 if FAIL else 0)
