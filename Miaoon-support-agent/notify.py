"""Handoff alerts: email (SMTP) and/or Slack webhook. Both optional. Stdlib only."""
import os, json, smtplib, threading, urllib.request
from email.message import EmailMessage
import store


def _fmt(h, transcript):
    link = os.getenv("PUBLIC_URL", "").rstrip("/")
    lines = [f"New {h['kind'].upper()} handoff #{h['id']}", "",
             f"Contact: {h.get('contact') or 'not shared yet'}",
             f"Why: {h['reason']}", "", "Summary:", h["summary"], "", "Transcript:"]
    lines += [f"  {r}: {t}" for r, t in transcript]
    if link:
        lines += ["", f"Reply in the dashboard: {link}/admin"]
    return "\n".join(lines)


def _email(subject, body):
    to = os.getenv("NOTIFY_TO", "hello@miaoon.in")
    key = os.getenv("RESEND_API_KEY", "").strip()
    if key:  # HTTPS API: works on hosts that block SMTP ports
        sender = os.getenv("NOTIFY_FROM") or "onboarding@resend.dev"
        payload = {"from": f"Miaoon Support Agent <{sender}>", "to": [to], "subject": subject, "text": body}
        req = urllib.request.Request("https://api.resend.com/emails", json.dumps(payload).encode(),
                                     {"Authorization": "Bearer " + key, "Content-Type": "application/json",
                                      "User-Agent": "miaoon-support-agent/1.0"})
        urllib.request.urlopen(req, timeout=15).read()
        print("notify: email sent", flush=True)
        return
    host = os.getenv("SMTP_HOST")
    if not host:
        return
    m = EmailMessage()
    m["Subject"], m["From"] = subject, os.getenv("NOTIFY_FROM") or os.getenv("SMTP_USER", "agent@miaoon.in")
    m["To"] = to
    m.set_content(body)
    with smtplib.SMTP(host, int(os.getenv("SMTP_PORT", "587")), timeout=20) as s:
        s.starttls()
        if os.getenv("SMTP_USER"):
            s.login(os.getenv("SMTP_USER"), os.getenv("SMTP_PASS", ""))
        s.send_message(m)


def _slack(body):
    url = os.getenv("SLACK_WEBHOOK_URL")
    if not url:
        return
    req = urllib.request.Request(url, json.dumps({"text": body}).encode(), {"Content-Type": "application/json"})
    urllib.request.urlopen(req, timeout=15).read()


def send(subject, body):
    def run():
        for fn, arg in ((_email, (subject, body)), (_slack, (subject + "\n" + body,))):
            try:
                fn(*arg)
            except Exception as e:
                print("notify error:", e)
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
        delay = float(os.getenv("TRANSCRIPT_IDLE_SECONDS", "300"))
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
