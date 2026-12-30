"""Handoff alerts: email (Resend or SMTP) and/or Slack webhook. Both optional. Stdlib only."""
import os, json, smtplib, threading, urllib.request, urllib.error
from email.message import EmailMessage
import store

VERSION = "notify-v3"  # shows in the logs, to confirm which file is deployed


def _env(name, default=""):
    """Read a setting, ignoring stray spaces or quotes pasted into Render."""
    return os.getenv(name, "").strip().strip("\"'").strip() or default


def _fmt(h, transcript):
    link = _env("PUBLIC_URL").rstrip("/")
    lines = [f"New {h['kind'].upper()} handoff #{h['id']}", "",
             f"Contact: {h.get('contact') or 'not shared yet'}",
             f"Why: {h['reason']}", "", "Summary:", h["summary"], "", "Transcript:"]
    lines += [f"  {r}: {t}" for r, t in transcript]
    if link:
        lines += ["", f"Reply in the dashboard: {link}/admin"]
    return "\n".join(lines)


def _email(subject, body):
    to = _env("NOTIFY_TO", "hello@miaoon.in")
    key = _env("RESEND_API_KEY")
    if key:  # HTTPS API: works on hosts that block SMTP ports
        sender = _env("NOTIFY_FROM", "agent@reply.miaoon.in")
        print(f"{VERSION}: sending from {sender} to {to}", flush=True)
        print(f"{VERSION}: key starts {key[:8]}, length {len(key)}", flush=True)
        payload = {"from": f"Miaoon Support Agent <{sender}>", "to": [to], "subject": subject, "text": body}
        req = urllib.request.Request("https://api.resend.com/emails", json.dumps(payload).encode(),
                                     {"Authorization": "Bearer " + key, "Content-Type": "application/json",
                                      "User-Agent": "miaoon-support-agent/1.0"})
        urllib.request.urlopen(req, timeout=15).read()
        print(f"{VERSION}: email sent", flush=True)
        return
    host = _env("SMTP_HOST")
    if not host:
        print(f"{VERSION}: no RESEND_API_KEY or SMTP_HOST, email skipped", flush=True)
        return
    m = EmailMessage()
    m["Subject"], m["From"] = subject, _env("NOTIFY_FROM") or _env("SMTP_USER", "agent@miaoon.in")
    m["To"] = to
    m.set_content(body)
    with smtplib.SMTP(host, int(_env("SMTP_PORT", "587")), timeout=20) as s:
        s.starttls()
        if _env("SMTP_USER"):
            s.login(_env("SMTP_USER"), os.getenv("SMTP_PASS", ""))
        s.send_message(m)


def _slack(body):
    url = _env("SLACK_WEBHOOK_URL")
    if not url:
        return
    req = urllib.request.Request(url, json.dumps({"text": body}).encode(), {"Content-Type": "application/json"})
    urllib.request.urlopen(req, timeout=15).read()


def send(subject, body):
    def run():
        for channel, fn, args in (("email", _email, (subject, body)),
                                  ("slack", _slack, (subject + "\n" + body,))):
            try:
                fn(*args)
            except urllib.error.HTTPError as e:
                detail = e.read().decode(errors="replace")[:300]
                print(f"{VERSION}: {channel} error {e.code}: {detail}", flush=True)
            except Exception as e:
                print(f"{VERSION}: {channel} error: {e}", flush=True)
    threading.Thread(target=run, daemon=True).start()


def handoff(h, transcript):
    send(f"[Miaoon support] {h['kind']} handoff #{h['id']}", _fmt(h, transcript))


def contact_update(sid, contact):
    send("[Miaoon support] contact shared", f"A customer shared contact details: {contact}\nConversation: {sid}")


def _details(p):
    fields = (("Name", "full_name"), ("Email", "email"), ("Phone", "phone"),
              ("Company", "company"), ("Website", "website"))
    return "\n".join(f"{label}: {p.get(key) or '-'}" for label, key in fields)


def new_lead(profile):
    """Sent as soon as a visitor submits the pre-chat form."""
    send(f"[Miaoon support] new contact: {profile['full_name']}", _details(profile))


_timers, _timers_lock = {}, threading.Lock()


def schedule_transcript(sid):
    """Email the whole chat once the visitor has been quiet for a while."""
    with _timers_lock:
        if sid in _timers:
            _timers[sid].cancel()
        delay = float(_env("TRANSCRIPT_IDLE_SECONDS", "300"))
        t = _timers[sid] = threading.Timer(delay, _send_transcript, (sid,))
        t.daemon = True
        t.start()


def _send_transcript(sid):
    with _timers_lock:
        _timers.pop(sid, None)
    p = store.get_prechat(sid) or {}
    chat = "\n\n".join(f"{m['role']}: {m['text']}" for m in store.messages(sid))
    send(f"[Miaoon support] chat with {p.get('full_name') or 'visitor'}",
         f"{_details(p)}\n\nTranscript:\n\n{chat}")
