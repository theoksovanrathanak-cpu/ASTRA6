"""The desk chat — what it is allowed to say.

Every answer is checked against a context the caller hands in, so the rules can be tested
without a feed: the quote it repeats, the signal row it reads, the frame it describes, and
the trade it parses out of a sentence. The interesting cases are the refusals: no price
means no price, a stop on the wrong side means the trade is not read back as ready, and a
visitor is never told a publish button is waiting.

    python3 tests/chat_test.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import chat as C  # noqa: E402

PASS = FAIL = 0


def check(name, cond, extra=None):
    global PASS, FAIL
    if cond:
        PASS += 1
        print("  PASS  " + name)
    else:
        FAIL += 1
        print("  FAIL  " + name + ("" if extra is None else "  " + repr(extra)))


QUOTE = {"price": 3571.32, "bid": 3571.27, "ask": 3571.37, "spread": 0.1,
         "age": 0.4, "stale": False, "connected": True}
SIG = [{"id": "s1", "side": "BUY", "entry": 3571.9, "sl": 3568.0, "tp1": 3578.4,
        "tp2": 3586.0, "note": "break of the London high", "status": "open", "at": 1795700181}]
FLOW = {"status": "ok", "delta": 412, "candles": 38,
        "imbalance": {"marks": 6, "stacked": 2},
        "absorption": [{"price": 3571.30, "volume": 34, "candles": 3}],
        "profile": {"poc": 3571.30, "vah": 3572.10, "val": 3570.80}}
CTX = {"symbol": "XAUUSD", "decimals": 2, "quote": QUOTE, "signals": SIG, "flow": FLOW,
       "owner": False}


def ask(text, **over):
    ctx = dict(CTX)
    ctx.update(over)
    return C.answer(text, ctx)


print("price")
r = ask("what is the price")
check("a quote question is answered with the feed's own price", "3,571.32" in r["reply"], r["reply"])
check("and it names the bid, the ask and the spread", "bid 3,571.27" in r["reply"]
      and "ask 3,571.37" in r["reply"] and "spread 0.10" in r["reply"], r["reply"])
check("and how old the quote is", "0.4 s old" in r["reply"], r["reply"])
r = ask("price", quote={"connected": False, "price": None})
check("no quote means no number, and it says why", "3,571" not in r["reply"]
      and "no price to give you" in r["reply"], r["reply"])
r = ask("price", quote=dict(QUOTE, bid=None, ask=None))
check("a wire that sends one price is not given a made-up spread",
      "one price, no bid or ask" in r["reply"] and "spread" not in r["reply"], r["reply"])
r = ask("price", quote=dict(QUOTE, stale=True, connected=False))
check("a stale, disconnected feed is labelled as such", "stale" in r["reply"]
      and "socket is down" in r["reply"], r["reply"])

print("signal")
r = ask("what is the signal")
check("the last signal is read back with its entry first", "BUY XAUUSD" in r["reply"]
      and "entry 3,571.90" in r["reply"] and "SL 3,568.00" in r["reply"], r["reply"])
check("and its targets and note travel with it",
      "TP1 3,578.40" in r["reply"] and "London high" in r["reply"], r["reply"])
r = ask("signal", signals=[])
check("with nothing published it says so instead of inventing a trade",
      "No signal has been published" in r["reply"], r["reply"])

print("order flow")
r = ask("order flow?")
check("the read carries the delta and the candle count", "session delta +412" in r["reply"]
      and "38 candles" in r["reply"], r["reply"])
check("and the imbalance levels, stacked ones counted", "6 imbalance levels (2 stacked)"
      in r["reply"], r["reply"])
check("and the absorption band with its quotes and candles",
      "absorption at 3,571.30 · 34 quotes over 3 candles" in r["reply"], r["reply"])
check("and the profile levels", "POC 3,571.30" in r["reply"] and "3,570.80" in r["reply"], r["reply"])
check("it never lets the volume read as traded size",
      "estimated, not traded size" in r["reply"], r["reply"])
r = ask("delta", flow={"status": "empty"})
check("an empty window is not described as a flat market",
      "no order-flow read" in r["reply"], r["reply"])

print("a trade written out")
r = ask("buy 3571 stop 3568 target 3580")
check("a plain sentence becomes a trade with entry, stop and target",
      r.get("draft") == {"side": "BUY", "entry": 3571.0, "sl": 3568.0,
                         "tp1": 3580.0, "tp2": None, "tp3": None}, r.get("draft"))
check("the reply reads the trade back with its numbers",
      "entry 3,571.00" in r["reply"] and "stop 3,568.00" in r["reply"], r["reply"])
r = ask("buy 3571 stop 3568", owner=True)
check("the desk is told it is ready to publish", "Ready to publish" in r["reply"]
      and r.get("can_publish") is True, r["reply"])
r = ask("buy 3571 stop 3568", owner=False)
check("a visitor is never offered the publish button", "Only the desk can publish" in r["reply"]
      and not r.get("can_publish"), r["reply"])
r = ask("sell 3572 sl 3578 tp 3560")
check("a sell is read with its stop above and its target below",
      r.get("draft")["side"] == "SELL" and r["draft"]["sl"] == 3578.0
      and r["draft"]["tp1"] == 3560.0, r.get("draft"))
r = ask("buy 3571 stop 3575")
check("a stop on the wrong side is refused, not read back as ready",
      r.get("draft") is None and "BUY stop sits below the entry" in r["reply"], r["reply"])
r = ask("sell 3571 stop 3560")
check("the same for a sell stop below the entry", r.get("draft") is None
      and "SELL stop sits above the entry" in r["reply"], r["reply"])
r = ask("buy 3571 stop 3568 target 3560")
check("a target on the wrong side is refused", r.get("draft") is None
      and "above a BUY entry" in r["reply"], r["reply"])
r = ask("buy 3571")
check("a trade with no stop is held, with the rule spelled out",
      r.get("draft")["sl"] is None and "below it" in r["reply"], r["reply"])
check("a wordless number is not a trade", C.answer("3571", CTX)["intent"] != "draft")

print("everything else")
r = ask("what can you do")
check("help lists only what it can actually answer", "price" in r["reply"]
      and "signal" in r["reply"] and "order flow" in r["reply"], r["reply"])
r = ask("what will gold do tomorrow")
check("a forecast is not answered with a number", r["intent"] == "unknown"
      and "3,5" not in r["reply"], r["reply"])
check("every answer carries the chips the drawer offers",
      all(k in r["chips"] for k in ("price", "signal", "order flow")))
check("an empty question is the help text, not an error", C.answer("", CTX)["intent"] == "help")
check("no answer is ever empty", all(C.answer(q, CTX)["reply"].strip()
      for q in ("price", "signal", "order flow", "buy 1 stop 0", "???", "")))

print("the route the page calls")
_M = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "main.py")).read()
check("main.py serves POST /api/chat", '@app.post("/api/chat")' in _M)
check("and it builds the answer from the tape, not from a model",
      "import chat as CHAT" in _M and "_tape_payload(" in _M.split('@app.post("/api/chat")')[1][:2600])
check("the quote it passes is the header's own quote",
      "OF.feed_for(sym)" in _M.split('@app.post("/api/chat")')[1][:2600])
check("only the owner is told a draft can be published",
      "OWNER.read_session(request) == OWNER.OWNER_EMAIL" in _M.split('@app.post("/api/chat")')[1][:2600])

print("\n%d passed, %d failed" % (PASS, FAIL))
sys.exit(1 if FAIL else 0)
