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

print("the diagnostic that explains a refusal")
import sys
import types

O.configured = lambda: False
O.missing = lambda: ["EXN_API_KEY", "EXN_PRIVATE_KEY", "EXN_ACCOUNT_ID"]
D0 = O.diagnose()
check("nothing configured is named, and no request is attempted",
      "missing" in D0["verdict"] and "EXN_API_KEY" in D0["verdict"]
      and D0["candidates"] == [], D0["verdict"])

O.missing = lambda: []
O.configured = lambda: True
os.environ.update({"EXN_API_KEY": "exnsk-abcdef", "EXN_ACCOUNT_ID": "12345678",
                   "EXN_PRIVATE_KEY": "zz"})
D1 = O.diagnose()
check("an Exness key is recognised by its prefix", D1["api_key"]["starts_exnsk"] is True)
check("a 2-character private key is reported as unusable, with the reason",
      D1["private_key"]["loads"] is False and D1["private_key"]["shape"] == "unrecognised"
      and D1["private_key"]["error"], D1["private_key"])
check("and the verdict says which setting to fix", "EXN_PRIVATE_KEY" in D1["verdict"], D1["verdict"])

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization
seed = Ed25519PrivateKey.generate()
raw = seed.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw,
                         serialization.NoEncryption())
pub = seed.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
os.environ["EXN_PRIVATE_KEY"] = raw.hex() + pub.hex()
called = {}


class FakeResp:
    status_code = 401
    text = '{"code":"1001","message":"AUTH_INVALID_SIGNATURE"}'
    headers = {"Date": "Thu, 01 Jan 2026 00:00:00 GMT"}

    def json(self):
        return {"code": "1001", "message": "AUTH_INVALID_SIGNATURE"}


fake = types.ModuleType("requests")
fake.get = lambda url, **kw: (called.setdefault("urls", []).append(url) or FakeResp())
sys.modules["requests"] = fake
os.environ.pop("EXN_DISCOVERY_BASE_URL", None)
D2 = O.diagnose()
check("a well-formed key pair loads, checked against its own public half",
      D2["private_key"]["loads"] is True and D2["private_key"]["shape"] == "hex128", D2["private_key"])
check("every candidate Gateway host is probed and its status recorded",
      [c["status"] for c in D2["candidates"]] == [401, 401] and len(called["urls"]) == 2,
      D2["candidates"])
check("the venue's own error code and words are carried through",
      D2["candidates"][0]["code"] == "1001"
      and "AUTH_INVALID_SIGNATURE" in D2["candidates"][0]["detail"], D2["candidates"][0])
check("the clock offset the gateway sees is reported, not assumed",
      isinstance(D2["clock_offset_s"], float), D2["clock_offset_s"])
check("a 401 verdict names the three things it can actually mean",
      "401" in D2["verdict"] and "rotated" in D2["verdict"] and "EXN_DISCOVERY_BASE_URL" in D2["verdict"],
      D2["verdict"])
check("no key material ever leaves the diagnostic",
      "exnsk-abcdef" not in str(D2) and raw.hex() not in str(D2), "leak")
sys.modules.pop("requests", None)

print("finding the Gateway host the account was given")
os.environ.pop("EXN_DISCOVERY_BASE_URL", None)
for alias in ("EXN_GATEWAY_URL", "EXN_GATEWAY", "EXNESS_GATEWAY_URL", "EXNESS_DISCOVERY_BASE_URL"):
    os.environ.pop(alias, None)
check("with no Gateway set, the review hosts are the fallback and it is visible",
      [g for g in O.gateways()] == list(O.REVIEW_HOSTS) and O.gateway_env() == ("", ""))
for alias in ("EXN_GATEWAY_URL", "EXN_GATEWAY", "EXNESS_GATEWAY_URL", "EXNESS_DISCOVERY_BASE_URL"):
    os.environ[alias] = "https://gw-%s.exness.com" % alias.lower()
    name, value = O.gateway_env()
    check("%s is honoured as the Gateway, since Exness' own examples use it" % alias,
          value == "https://gw-%s.exness.com" % alias.lower()
          and O.gateways() == [value], (name, value))
    D = O.diagnose()
    check("and the diagnostic names which variable carried it", D["gateway_env_name"] == alias
          and D["gateway_env"], (D["gateway_env_name"], D["gateway_env"]))
    os.environ.pop(alias, None)
os.environ["EXN_DISCOVERY_BASE_URL"] = "https://gw-real.exness.com"
check("the documented name wins when several are set",
      O.gateway_env()[0] == "EXN_DISCOVERY_BASE_URL", O.gateway_env())
check("a host being tried is probed before the configured one, without duplication",
      O.gateways(["https://gw-candidate.exness.com"])[0] == "https://gw-candidate.exness.com"
      and O.gateways(["https://gw-real.exness.com"]) == ["https://gw-real.exness.com"],
      O.gateways(["https://gw-real.exness.com"]))
os.environ.pop("EXN_DISCOVERY_BASE_URL", None)

print("the helper the chart asks through")
_M = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "main.py")).read()
check("the terminal's history is Exness market data, not a third-party chart feed",
      "OF.candles(sym, gran, count)" in _M and "fetch_candles(gran" not in _M.split("def _venue_candles")[1][:600])
check("a failed Exness fetch surfaces as a reason", "raise RuntimeError(got.get(\"error\")" in _M)

print("\n%d passed, %d failed" % (PASS, FAIL))
sys.exit(1 if FAIL else 0)
