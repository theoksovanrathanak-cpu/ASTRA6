/* The desk chat: a slide-over that answers from the same numbers as the chart.

   It is not a language model and it never pretends to be one. The page posts a sentence to
   /api/chat, the server assembles an answer out of the quote, the last published signal and
   one tape frame, and this component prints exactly that. If the server cannot be reached
   the drawer says so; if a trade comes back as a draft, the owner gets one button to
   publish it, and that button calls the same /api/signals endpoint the drawer's form does.

   Everything the reader types stays on this page. */

import React, { useCallback, useEffect, useRef, useState } from 'react';

const GREETING = {
  role: 'desk',
  text: 'Ask me for the price, the last signal, or the order flow. I answer only from what '
    + 'the tape measured — I will not invent a number. You can also write a trade: '
    + '"buy 3571 stop 3568 target 3580".',
  chips: ['price', 'signal', 'order flow'],
};

const CLOCK = (t) => {
  try { return new Date((t || 0) * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  catch (e) { return ''; }
};

export default function Chat({ open, onClose, sym, owner }) {
  const [log, setLog] = useState([GREETING]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(0);
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    const t = setTimeout(() => { if (inputRef.current) inputRef.current.focus(); }, 60);
    return () => { window.removeEventListener('keydown', esc); clearTimeout(t); };
  }, [open, onClose]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log, open]);

  const push = (m) => setLog((l) => [...l, m]);

  const send = useCallback(async (raw) => {
    const q = String(raw == null ? text : raw).trim();
    if (!q || busy) return;
    setText('');
    push({ role: 'you', text: q, at: Date.now() / 1000 });
    setBusy(true);
    try {
      const r = await fetch('/api/chat', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: q, sym: sym || 'auto' }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || d.ok === false) throw new Error((d && d.error) || ('http ' + r.status));
      push({ role: 'desk', text: d.reply || '—', tone: d.tone, intent: d.intent,
        draft: d.draft, canPublish: !!d.can_publish, chips: d.chips, at: d.at });
    } catch (e) {
      push({ role: 'desk', tone: 'bad',
        text: 'I could not reach the server, so I have no fresh numbers for you. '
          + 'The chart keeps the last frame it had.' });
    }
    setBusy(false);
  }, [text, busy, sym]);

  const publish = useCallback(async (draft, idx) => {
    if (!draft) return;
    setBusy(true);
    try {
      const r = await fetch('/api/signals', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        const why = (d && d.detail && (d.detail.error || d.detail)) || d.error || ('http ' + r.status);
        throw new Error(String(typeof why === 'string' ? why : 'the server refused it').replace(/_/g, ' '));
      }
      const n = Number(d.pushed || 0);
      setLog((l) => l.map((m, i) => (i === idx ? { ...m, draft: null, canPublish: false } : m)));
      push({ role: 'desk', tone: n ? 'ok' : 'muted', at: Date.now() / 1000,
        text: n
          ? 'Published. The card went to ' + n + (n === 1 ? ' phone' : ' phones') + ' with the entry on it.'
          : (Number(d.devices || 0) === 0
            ? 'Published, but no phone is subscribed yet, so nothing rang. Turn alerts on in the menu.'
            : 'Published, but the push service refused the card on every device.') });
    } catch (e) {
      push({ role: 'desk', tone: 'bad', text: 'Not published: ' + e.message });
    }
    setBusy(false);
  }, []);

  if (!open) return null;

  return (
    <div className="chatwrap" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="chat" role="dialog" aria-label="Desk chat">
        <div className="chat-h">
          <span>Desk chat</span>
          <span className="chat-sym">{sym === 'auto' ? 'auto' : sym}</span>
          <button className="x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="chat-log" ref={listRef}>
          {log.map((m, i) => (
            <div key={i} className={'msg ' + (m.role === 'you' ? 'me' : 'desk')
              + (m.tone ? ' ' + m.tone : '')}>
              <div className="bubble">
                {String(m.text || '').split('\n').map((line, k) => (
                  <span className="ln" key={k}>{line}</span>
                ))}
                {m.draft && owner && m.canPublish ? (
                  <button className="pub" disabled={busy} onClick={() => publish(m.draft, i)}>
                    Publish {m.draft.side} {Number(m.draft.entry).toFixed(2)} · notify phones
                  </button>
                ) : null}
                {m.role === 'desk' && m.chips ? (
                  <span className="chips">
                    {m.chips.map((c) => (
                      <button key={c} className="chip" onClick={() => send(c)} disabled={busy}>{c}</button>
                    ))}
                  </span>
                ) : null}
              </div>
              <span className="at">{m.role === 'you' ? 'you' : 'desk'} {CLOCK(m.at)}</span>
            </div>
          ))}
          {busy ? <div className="msg desk"><div className="bubble typing">reading the tape…</div></div> : null}
        </div>

        <form className="chat-in" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <input
            ref={inputRef}
            value={text}
            onChange={(e) => { setText(e.target.value); setSent(0); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder="price · signal · order flow · buy 3571 stop 3568"
            aria-label="Message the desk"
            maxLength={280}
          />
          <button type="submit" disabled={busy || !text.trim()} aria-label="Send">↑</button>
        </form>
        <div className="chat-note">
          Answers come from the same quote, signal and tape the chart reads. Volume is counted
          quotes split by the tick rule — estimated, not traded size.
        </div>
      </div>
    </div>
  );
}
