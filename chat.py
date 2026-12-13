"""The desk chat: answers built from the numbers the terminal already serves.

No model, no guessing. Every sentence this module returns is assembled from a value the
caller handed it - the live quote, the last published signal, one tape frame - and when a
value is missing it says that instead of filling the gap. That is the whole design: a chat
that can only repeat what the engine measured cannot be talked into inventing a price.

The context is passed in, so the same code is testable without a feed:

    ctx = {
        "symbol": "XAUUSD", "decimals": 2,
        "quote": {"price": 3571.32, "bid": 3571.27, "ask": 3571.37, "spread": 0.1,
                  "age": 0.4, "stale": False, "connected": True},
        "signals": [ {...} ],          # newest first, the rows /api/signals returns
        "flow": {...},                 # one tape frame's order-flow fields
        "owner": False,
    }
"""

import re
import time

NUM = re.compile(r"[-+]?\d+(?:[.,]\d+)?")
CALL = re.compile(r"\b(buy|long|sell|short)\b", re.I)

CHIPS = ["price", "signal", "order flow", "what can you do"]


def _nums(s):
    out = []
    for raw in NUM.findall(s or ""):
        try:
            out.append(float(raw.replace(",", "")))
        except ValueError:
            pass
    return out


def money(v, d=2):
    if v is None:
        return "—"
    try:
        return format(float(v), ",.%df" % d)
    except (TypeError, ValueError):
        return str(v)


def _signed(v):
    try:
        n = float(v)
    except (TypeError, ValueError):
        return "—"
    return ("+" if n > 0 else "") + ("%.0f" % n)


def _price_reply(ctx):
    q = ctx.get("quote") or {}
    d = int(ctx.get("decimals") or 2)
    sym = ctx.get("symbol") or "the instrument"
    if not q or q.get("price") is None:
        return {"intent": "price", "tone": "warn",
                "reply": "The feed is not printing %s right now, so there is no price to "
                         "give you. The chart stays empty rather than showing a guess." % sym}
    bits = ["%s %s" % (sym, money(q.get("price"), d))]
    if q.get("bid") is not None and q.get("ask") is not None:
        bits.append("bid %s / ask %s" % (money(q.get("bid"), d), money(q.get("ask"), d)))
        if q.get("spread") is not None:
            bits.append("spread %s" % money(q.get("spread"), max(2, d)))
    else:
        bits.append("the wire sent one price, no bid or ask")
    if q.get("age") is not None:
        bits.append("%.1f s old" % float(q["age"]))
    if q.get("stale"):
        bits.append("stale")
    if q.get("change_pct") is not None:
        bits.append("%+.2f%% today" % float(q["change_pct"]))
    text = " · ".join(bits)
    if not q.get("connected", True):
        text += "\nThe socket is down; this is the last quote the tape kept."
    return {"intent": "price", "tone": "ok", "reply": text}


def _signal_reply(ctx):
    sigs = ctx.get("signals") or []
    d = int(ctx.get("decimals") or 2)
    if not sigs:
        return {"intent": "signal", "tone": "muted",
                "reply": "No signal has been published yet. The desk posts one from the "
                         "drawer (Send signal) or from chat, and every phone that turned "
                         "alerts on gets the entry with it."}
    s = sigs[0]
    bits = ["%s %s" % (s.get("side") or "?", ctx.get("symbol") or "")]
    if s.get("entry") is not None:
        bits.append("entry %s" % money(s["entry"], d))
    if s.get("sl") is not None:
        bits.append("SL %s" % money(s["sl"], d))
    for i, k in enumerate(("tp1", "tp2", "tp3"), 1):
        if s.get(k) is not None:
            bits.append("TP%d %s" % (i, money(s[k], d)))
    if s.get("status") and s.get("status") != "open":
        bits.append(str(s["status"]))
    text = " · ".join(bits)
    if s.get("note"):
        text += "\n" + str(s["note"])[:120]
    if s.get("at"):
        try:
            text += "\npublished %s" % time.strftime("%d %b %H:%M", time.gmtime(int(s["at"])))
        except Exception:
            pass
    return {"intent": "signal", "tone": "ok", "reply": text}


def _flow_reply(ctx):
    f = ctx.get("flow") or {}
    if not f or f.get("status") == "empty":
        return {"intent": "flow", "tone": "muted",
                "reply": "The tape has no candles in this window yet, so there is no "
                         "order-flow read to give."}
    bits = []
    if f.get("delta") is not None:
        bits.append("session delta %s" % _signed(f.get("delta")))
    if f.get("candles") is not None:
        bits.append("%s candles" % int(f["candles"]))
    imb = f.get("imbalance") or {}
    n = imb.get("marks")
    if n:
        bits.append("%d imbalance level%s%s" % (n, "" if n == 1 else "s",
                    (" (%d stacked)" % imb["stacked"]) if imb.get("stacked") else ""))
    text = " · ".join(bits) if bits else "No order-flow numbers in this window."
    ab = (f.get("absorption") or [])[:2]
    d = int(ctx.get("decimals") or 2)
    for a in ab:
        text += "\nabsorption at %s · %s quotes over %s candles" % (
            money(a.get("price"), d), int(a.get("volume") or 0), int(a.get("candles") or 0))
    prof = f.get("profile") or {}
    if prof.get("poc") is not None:
        text += "\nPOC %s" % money(prof["poc"], d)
        if prof.get("vah") is not None and prof.get("val") is not None:
            text += " · value area %s – %s" % (money(prof["val"], d), money(prof["vah"], d))
    text += "\nCounted quotes, classified by the tick rule — estimated, not traded size."
    return {"intent": "flow", "tone": "ok", "reply": text}


def _draft_reply(text, ctx):
    side = "BUY" if CALL.search(text).group(1).lower() in ("buy", "long") else "SELL"
    nums = _nums(text)
    d = int(ctx.get("decimals") or 2)
    if not nums:
        return {"intent": "draft", "tone": "warn",
                "reply": "Say it as a trade: %s 3571 stop 3568, target 3580." % side.lower()}
    entry = nums[0]
    low = text.lower()
    rest = nums[1:]
    sl = rest[0] if rest else None
    tps = rest[1:]
    # an explicit "stop 3568" wins over position, so "buy tp 3580 stop 3568 3571" still works
    if "stop" in low or re.search(r"\bsl\b", low):
        cut = re.split(r"\bstop\b|\bsl\b", low, maxsplit=1)
        after = _nums(cut[1]) if len(cut) > 1 else []
        if after:
            sl = after[0]
    if "tp" in low or "target" in low:
        cut = re.split(r"\btp\d?\b|\btarget\b", low, maxsplit=1)
        after = _nums(cut[1]) if len(cut) > 1 else []
        tps = [v for v in after if v != sl][:3]
    draft = {"side": side, "entry": entry, "sl": sl,
             "tp1": tps[0] if len(tps) > 0 else None,
             "tp2": tps[1] if len(tps) > 1 else None,
             "tp3": tps[2] if len(tps) > 2 else None}
    if sl is None:
        return {"intent": "draft", "tone": "warn", "draft": draft,
                "reply": "%s at %s — now give it a stop (%s it), and I will hold it ready."
                         % (side, money(entry, d), "below" if side == "BUY" else "above")}
    if side == "BUY" and not sl < entry:
        return {"intent": "draft", "tone": "bad", "draft": None,
                "reply": "A BUY stop sits below the entry: %s is not below %s."
                         % (money(sl, d), money(entry, d))}
    if side == "SELL" and not sl > entry:
        return {"intent": "draft", "tone": "bad", "draft": None,
                "reply": "A SELL stop sits above the entry: %s is not above %s."
                         % (money(sl, d), money(entry, d))}
    for i, v in enumerate(tps, 1):
        if v is None:
            continue
        if side == "BUY" and v <= entry:
            return {"intent": "draft", "tone": "bad", "draft": None,
                    "reply": "TP%d has to sit above a BUY entry (%s)." % (i, money(entry, d))}
        if side == "SELL" and v >= entry:
            return {"intent": "draft", "tone": "bad", "draft": None,
                    "reply": "TP%d has to sit below a SELL entry (%s)." % (i, money(entry, d))}
    bits = ["%s %s" % (side, ctx.get("symbol") or ""), "entry %s" % money(entry, d),
            "stop %s" % money(sl, d)]
    for i, v in enumerate(tps, 1):
        bits.append("TP%d %s" % (i, money(v, d)))
    text_out = " · ".join(bits)
    text_out += ("\nReady to publish — the card carries this entry."
                 if ctx.get("owner") else
                 "\nOnly the desk can publish it; this is the trade as I read it.")
    return {"intent": "draft", "tone": "ok", "draft": draft, "reply": text_out}


def _help_reply(ctx):
    return {"intent": "help", "tone": "muted",
            "reply": "I answer from what the engine already measured:\n"
                     "• price — the live quote, bid/ask and how old it is\n"
                     "• signal — the last published trade, entry first\n"
                     "• order flow — delta, imbalance, absorption, POC and value area\n"
                     "• buy 3571 stop 3568 target 3580 — read back as a trade to publish\n"
                     "I will not invent a number that the tape did not produce."}


def answer(text, ctx=None):
    """One question in, one grounded answer out."""
    ctx = ctx or {}
    raw = str(text or "").strip()
    low = raw.lower()
    if not raw:
        return dict(_help_reply(ctx), chips=CHIPS, ok=True)
    if CALL.search(raw) and _nums(raw):
        out = _draft_reply(raw, ctx)
    elif re.search(r"\b(price|quote|bid|ask|spread|where.*(price|gold))\b", low):
        out = _price_reply(ctx)
    elif re.search(r"\bsignal|entry|stop|target|\btp\b|\bsl\b|position|trade\b", low):
        out = _signal_reply(ctx)
    elif re.search(r"delta|imbalance|absorption|poc|value area|order.?flow|footprint|profile|volume", low):
        out = _flow_reply(ctx)
    elif re.search(r"help|what can|who are you|^\?", low):
        out = _help_reply(ctx)
    else:
        out = {"intent": "unknown", "tone": "muted",
               "reply": "I only answer what the tape can back: price, signal, order flow, "
                        "or a trade written out (buy 3571 stop 3568)."}
    out.setdefault("chips", CHIPS)
    out["ok"] = True
    out["at"] = int(time.time())
    if out.get("draft") and ctx.get("owner"):
        out["can_publish"] = True
    return out
