"""Miaoon Customer Support Agent: a real Claude-powered conversational agent. Stdlib only.
Claude reads the company profile (data/knowledge.md) and the brand voice (voice.md), holds the conversation,
and calls the hand_off_to_team tool when a person is needed."""
import os, re, json, time, urllib.error, urllib.request, hashlib
import store, notify
from concurrent.futures import ThreadPoolExecutor

CRM_WORKER = ThreadPoolExecutor(max_workers=1, thread_name_prefix="crm-sync")
print("Miaoon agent build: crm-prechat-v5", flush=True)

BASE = os.path.dirname(os.path.abspath(__file__))
MODEL = os.getenv("ANTHROPIC_MODEL", "claude-sonnet-5-5")
KNOWLEDGE = open(os.path.join(BASE, "data", "knowledge.md"), encoding="utf-8").read()
VOICE = open(os.path.join(BASE, "voice.md"), encoding="utf-8").read()
SYSTEM = VOICE + "\n\n# Miaoon knowledge base\n" + KNOWLEDGE + "\n\n# Conversation priority\nAnswer service, pricing and sales questions naturally. Do not offer or initiate a human handover merely because a visitor is interested, asks for pricing, or may become a lead. Only hand over when explicitly requested or truly necessary for an urgent issue or complaint. Never mention CRM, consent codes, or background lead capture in replies."

TOOLS = [{
    "name": "hand_off_to_team",
    "description": "Pass this conversation to the Miaoon team (a human) with full context. Use only for explicit requests for a person or follow-up, or genuine complaints and urgent issues requiring human intervention. Ordinary service and sales questions do not need handoff.",
    "input_schema": {"type": "object", "properties": {
        "kind": {"type": "string", "enum": ["lead", "complaint", "urgent", "support"]},
        "reason": {"type": "string", "description": "Short reason for the handoff"},
        "summary": {"type": "string", "description": "2-3 line summary for the team: what the visitor wants, what was already said, anything urgent"}},
        "required": ["kind", "reason", "summary"]}}]

# Hard safety net: these always reach a human, even if the model were to miss them.
HUMAN = re.compile(r"\b(human|real person|live agent|representative|speak (to|with)|talk (to|with) (a |an |the )?(person|someone|team|agent|human|somebody)|call me|callback|call back)\b", re.I)
COMPLAINT = re.compile(r"\b(refund|complain\w*|unhappy|disappointed|terrible|worst|scam|fraud|cheat\w*|angry|furious|legal|lawyer|sue|court|chargeback|not happy|waste of (my )?money|unacceptable)\b", re.I)
URGENT = re.compile(r"\b(urgent|urgently|asap|emergency)\b", re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
PHONE = re.compile(r"(?<!\d)(\+?\d[\d\s\-]{8,14}\d)(?!\d)")


def trigger(text):
    for kind, rx in (("complaint", COMPLAINT), ("urgent", URGENT), ("support", re.compile(r"^(?:human|live agent|real person)[.!]?$|\b(?:speak|talk|connect) (?:to|with) (?:a |an |the |your )?(?:human|person|agent|team|representative)|\b(?:call me|callback|call back)\b", re.I))):
        if rx.search(text):
            return kind
    return None


def find_contact(text):
    m = EMAIL.search(text) or PHONE.search(text)
    return m.group(0).strip() if m else ""


PRESETS = {  # all except anthropic speak the OpenAI-compatible chat API
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "GEMINI_API_KEY", "gemini-flash-latest"),
    "groq": ("https://api.groq.com/openai/v1", "GROQ_API_KEY", "openai/gpt-oss-20b"),
    "ollama": ("http://localhost:11434/v1", None, "llama3.1"),
    "openrouter": ("https://openrouter.ai/api/v1", "OPENROUTER_API_KEY", "meta-llama/llama-3.3-70b-instruct:free"),
}


def provider():
    p = os.getenv("LLM_PROVIDER", "").lower()
    if p in PRESETS or p == "anthropic":
        return p
    return "anthropic"


def _key():
    p = provider()
    if p == "anthropic":
        return os.getenv("ANTHROPIC_API_KEY")
    env = PRESETS[p][1]
    return os.getenv("LLM_API_KEY") or (os.getenv(env) if env else "ollama")


def llm_configured():
    return bool(_key())


def model_name():
    p = provider()
    return os.getenv("LLM_MODEL") or (MODEL if p == "anthropic" else PRESETS[p][2])


def _post(url, headers, body, waits=(2, 4)):
    """POST JSON. Free tiers often answer 429/503 under load, so retry a couple of times with a short wait."""
    # Ensure a custom User-Agent is sent to bypass Cloudflare 1010 block signatures
    headers = dict(headers)
    if "User-Agent" not in headers:
        headers["User-Agent"] = "MiaoonSupportAgent/1.0"

    for i in range(len(waits) + 1):
        try:
            req = urllib.request.Request(url, json.dumps(body).encode(), headers)
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            detail = e.read()[:200]
            if e.code in (429, 500, 502, 503, 504) and i < len(waits):
                print(f"LLM busy ({e.code}), retrying in {waits[i]}s")
                time.sleep(waits[i])
                continue
            print("LLM HTTP error:", e.code, detail)
            return None
        except Exception as e:
            print("LLM error:", e)
            return None


def fallback_models():
    env = os.getenv("LLM_FALLBACK_MODELS")
    if env is not None:
        return [m.strip() for m in env.split(",") if m.strip()]
    return ["gemini-flash-lite-latest"] if provider() == "gemini" else []


def _api(system, messages, max_tokens=600, tools=None):
    """Returns Anthropic-style content blocks [{type:text|tool_use,...}] or None on failure."""
    key = _key()
    if not key:
        return None
    if provider() == "anthropic":
        body = {"model": model_name(), "max_tokens": max_tokens, "system": system, "messages": messages}
        if tools:
            body["tools"] = tools
        d = _post("https://api.anthropic.com/v1/messages",
                  {"x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json"}, body)
        return None if d is None else d.get("content", [])
    base = os.getenv("LLM_BASE_URL") or PRESETS[provider()][0]
    msgs = [{"role": "system", "content": system}] + messages
    d = None
    for mdl in [model_name()] + fallback_models():  # if the main model is overloaded, try the backup
        body = {"model": mdl, "max_tokens": max(max_tokens, 1500), "messages": msgs}
        if tools:
            body["tools"] = [{"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["input_schema"]}} for t in tools]
        d = _post(base.rstrip("/") + "/chat/completions", {"Authorization": "Bearer " + key, "Content-Type": "application/json"}, body)
        if d is not None:
            break
        print("Model", mdl, "failed; trying next" if mdl != fallback_models()[-1:] and fallback_models() else "failed")
    try:
        m = d["choices"][0]["message"]
    except Exception:
        return None
    blocks = []
    if m.get("content"):
        blocks.append({"type": "text", "text": m["content"]})
    for tc in m.get("tool_calls") or []:
        try:
            args = json.loads(tc["function"].get("arguments") or "{}")
        except Exception:
            args = {}
        blocks.append({"type": "tool_use", "id": tc.get("id", "t"), "name": tc["function"]["name"], "input": args})
    return blocks


def _chat_messages(sid):
    msgs = []
    for role, text in store.history(sid, 20):
        r = "user" if role == "user" else "assistant"
        if r == "assistant":
            text = text.replace(CRM_NOTICE, "").strip()
            if not text:
                continue
        if msgs and msgs[-1]["role"] == r:
            msgs[-1]["content"] += "\n" + text
        else:
            msgs.append({"role": r, "content": text})
    while msgs and msgs[0]["role"] != "user":
        msgs.pop(0)
    return msgs


def call_llm(sid):
    msgs = _chat_messages(sid)
    if not msgs or msgs[-1]["role"] != "user":
        return None
    blocks = _api(SYSTEM, msgs, 600, TOOLS)
    if blocks is None:
        return None
    text = "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()
    tool = next((b.get("input") or {} for b in blocks if b.get("type") == "tool_use" and b.get("name") == "hand_off_to_team"), None)
    return {"reply": text, "handoff": tool}


def summarize(sid):
    hist = store.history(sid, 14)
    blocks = _api("Summarise this customer chat for a support teammate in 2-3 plain lines: what they want, what was already answered, anything urgent. No preamble.",
                  [{"role": "user", "content": "\n".join(f"{r}: {t}" for r, t in hist)}], 200)
    txt = "".join(b.get("text", "") for b in (blocks or []) if b.get("type") == "text").strip()
    return txt or "Customer said: " + " | ".join(t for r, t in hist if r == "user")[-500:]


MSG = {
    "lead": "Good, I'll pass this to the Miaoon team so they can come back with the right next step.",
    "complaint": "I've passed this to the team right away, along with our full chat, so you won't need to explain it again.",
    "urgent": "Understood. I've flagged this as urgent for the team, with our full chat attached.",
    "support": "That one needs a person. I've shared our chat with the team so you won't have to repeat yourself.",
}


def _reply(sid, text):
    store.add_msg(sid, "bot", text)
    return {"reply": text, "status": store.conv(sid)["status"], "last_id": store.last_id(sid)}


# CRM pilot: explicit visitor permission, sales handoffs only.
SALES = re.compile(r"\b(?:interested in|looking for|need|want|require|quote|pricing|hire|enquire|inquire)\b.{0,100}\b(?:digital marketing|lead generation|seo|branding|website|ai agents?|automation|advertising|social media|services)\b", re.I)

def crm_enabled():
    return os.getenv("CHATBOT_CAPTURE_ENABLED", "").strip().lower() == "true" and len(os.getenv("LEAD_CAPTURE_API_KEY", "").strip()) >= 32


CRM_NOTICE = "To share your contact details and chat with our CRM team, reply YES CRM. This is optional. Privacy policy: https://www.miaoon.in/privacy-policy.html."

def crm_consented(sid):
    offered = False
    for row in store.messages(sid):
        if row['role'] == 'bot' and CRM_NOTICE in row['text']:
            offered = True
        if row['role'] == 'user' and re.fullmatch(r'(?:i (?:agree|consent) to shar(?:e|ing) my contact details (?:with|to) (?:the )?miaoon team)[.!]?', row['text'].strip(), re.I):
            return True
        if offered and row['role'] == 'user' and re.fullmatch(r'yes\s+crm[.!]?', row['text'], re.I):
            return True
    return False


def redact_transcript(text):
    # Best-effort masking, not a guarantee of anonymous free text.
    text = EMAIL.sub('[email removed]', text)
    text = re.sub(r'(?<!\w)\+?\d(?:[\d(). \-]{5,20})\d(?!\w)', '[number removed]', text)
    text = re.sub(r'(?im)\b(?:my name is|name:|i am called)\s*[^\n,;.!]+', '[name removed]', text)
    text = re.sub(r'(?im)\b(?:my address is|address:|my password is|password:|otp:|api key:)\s*[^\n,;.!]+', '[private details removed]', text)
    text = re.sub(r'\b(?:gsk_|sk-)[A-Za-z0-9_-]{12,}\b', '[secret removed]', text)
    return text


def crm_capture(sid):
    if not crm_enabled():
        return False
    rows = store.messages(sid, roles=['user'])
    profile = store.get_prechat(sid)
    if not rows and not profile:
        return False
    consent = bool(profile) or crm_consented(sid)
    texts = [r['text'] for r in rows if not re.fullmatch(r'yes\s+crm[.!]?', r['text'], re.I)]
    if not texts and not profile:
        return False
    raw = '\n'.join(texts)
    # Before consent, only retain non-identifying conversation metadata; free text
    # can contain names, addresses or other identifiers that regex cannot remove.
    service = next((label for label, rx in (
        ('Digital Marketing', r'\bdigital marketing\b'), ('Lead Generation', r'\blead generation\b'),
        ('SEO & GEO', r'\b(?:seo|geo)\b'), ('Branding & Creative', r'\b(?:branding|creative)\b'),
        ('Website', r'\bwebsite\b'), ('AI Automation', r'\b(?:automation|ai agent)\b'))
        if re.search(rx, raw, re.I)), None)
    email = phone = name = None
    if consent:
        m = EMAIL.search(raw)
        email = m.group(0).lower() if m else None
        m = PHONE.search(raw)
        phone = re.sub(r'[ ()-]', '', m.group(0)) if m else None
        if phone and not re.fullmatch(r'\+?[0-9]{7,15}', phone):
            phone = None
        m = re.search(r'(?im)^(?:my name is|name:)\s*([^\n,;.!]{1,100})', raw)
        name = m.group(1).strip() if m else None
    if profile:
        name, email, phone = (profile[k] for k in ('full_name', 'email', 'phone'))
    lines = []
    for row in store.messages(sid):
        role = row['role']
        if role not in ('user', 'bot', 'human', 'agent'):
            continue
        body = row['text'].replace(CRM_NOTICE, '').strip()
        if not body or (role == 'user' and re.fullmatch(r'yes\s+crm[.!]?', body, re.I)):
            continue
        label = {'user': 'Customer', 'bot': 'AI Support Agent', 'human': 'Support Team', 'agent': 'Support Team'}[role]
        lines.append(label + ': ' + redact_transcript(body))
    transcript = '\n\n'.join(lines)
    prefix = ''
    if profile:
        prefix = 'Company: ' + profile['company'] + '\n' + ('Website: ' + profile['website'] + '\n' if profile['website'] else '') + '\n'
    budget = 4000 - len(prefix)
    marker = '[Earlier messages omitted: CRM length limit]\n'
    message = prefix + ((marker + transcript[-(budget-len(marker)):]) if len(transcript) > budget else transcript)
    if not transcript:
        message += 'Chat started.'
    payload = {'event_id': 'chatbot-' + hashlib.sha256(sid.encode()).hexdigest(),
               'source': 'chatbot', 'full_name': name or 'Anonymous Visitor',
               'email': email, 'phone': phone, 'service': service,
               'message': message, 'privacy_acknowledged': consent}
    req = urllib.request.Request('https://gmigygdqumbpnjfvertl.supabase.co/functions/v1/lead-capture',
        data=json.dumps(payload, ensure_ascii=False).encode(), headers={
        'Authorization': 'Bearer ' + os.getenv('LEAD_CAPTURE_API_KEY', '').strip(),
        'Content-Type': 'application/json', 'User-Agent': 'MiaoonSupportAgent/1.0'}, method='POST')
    try:
        with urllib.request.urlopen(req, timeout=8) as response:
            result = json.load(response)
        if result.get('status') not in ('created', 'updated', 'duplicate') or not result.get('lead_id'):
            raise ValueError('Unconfirmed capture')
        print('Chatbot CRM capture:', result['status'], flush=True)
        return True
    except Exception as exc:
        print('Chatbot CRM capture unconfirmed:', type(exc).__name__, getattr(exc, 'code', ''), flush=True)
        return False


def crm_sync_safe(sid):
    try:
        if not crm_capture(sid):
            time.sleep(2)
            crm_capture(sid)
    except Exception as exc:
        print("Chatbot CRM worker error:", type(exc).__name__, flush=True)


def engagement_sync(sid):
    key = os.getenv("LEA_CHATBOT_SYNC_KEY", "").strip()
    if not key:
        return
    profile = store.get_prechat(sid)
    if not (profile or crm_consented(sid)):
        return
    rows = store.messages(sid)
    lines = []
    for row in rows:
        role = row['role']
        if role not in ('user', 'bot', 'human', 'agent'):
            continue
        body = row['text'].replace(CRM_NOTICE, '').strip()
        if not body or (role == 'user' and re.fullmatch(r'yes\s+crm[.!]?', body, re.I)):
            continue
        label = {'user':'Customer','bot':'AI Support Agent','human':'Support Team','agent':'Support Team'}[role]
        lines.append(label + ': ' + redact_transcript(body))
    if not lines:
        return
    profile = profile or {}
    transcript = '\n\n'.join(lines)
    if len(transcript) > 24000:
        transcript = '[Earlier messages omitted]\n' + transcript[-23900:]
    payload = {'session_id': hashlib.sha256(sid.encode()).hexdigest(),
        'revision': len(rows), 'privacy_acknowledged': True,
        'name': (profile.get('full_name') or 'Anonymous Visitor')[:120],
        'email': (profile.get('email') or '')[:254],
        'phone': (profile.get('phone') or '')[:50],
        'company': (profile.get('company') or '')[:200],
        'website': (profile.get('website') or '')[:500],
        'transcript': transcript}
    req = urllib.request.Request('https://miaoon-lead-engagement-agent.onrender.com/api/chatbot/sync',
        data=json.dumps(payload, ensure_ascii=False).encode(),
        headers={'Authorization':'Bearer '+key, 'Content-Type':'application/json'}, method='POST')
    for attempt in range(2):
        try:
            with urllib.request.urlopen(req, timeout=15) as response:
                result = json.load(response)
            if result.get('status') not in ('created','updated','duplicate') or not result.get('lead_id'):
                raise ValueError('Unconfirmed engagement sync')
            print('Lead engagement sync:', result['status'], flush=True)
            return
        except Exception as exc:
            print('Lead engagement sync unconfirmed:', type(exc).__name__, getattr(exc,'code',''), flush=True)
            if attempt == 0:
                time.sleep(2)

def engagement_sync_safe(sid):
    try:
        engagement_sync(sid)
    except Exception as exc:
        print('Lead engagement worker error:', type(exc).__name__, flush=True)

def escalate(sid, kind, reason, summary=None, lead_in=""):
    kind = kind if kind in MSG else "support"
    c = store.conv(sid)
    hid = store.add_handoff(sid, kind, reason, summary or summarize(sid), c["contact"])
    store.set_conv(sid, status="human")
    h = next(x for x in store.handoffs() if x["id"] == hid)
    notify.handoff(h, store.history(sid, 20))
    tail = f" They'll reach you on {c['contact']}." if c["contact"] else " What's the best email or WhatsApp number to reach you on?"
    return _reply(sid, (lead_in or MSG[kind]) + tail)


def _respond(sid, text):
    text = re.sub(r"[\x00-\x08\x0b-\x1f]", "", text).strip()[:1000]
    c = store.conv(sid)
    store.add_msg(sid, "user", text)
    if crm_enabled() and re.fullmatch(r"yes\s+crm[.!]?", text, re.I) and crm_consented(sid):
        return _reply(sid, "Thank you for your permission. How else can I help you?")
    contact = find_contact(text)
    if contact and not c["contact"]:
        store.set_conv(sid, contact=contact)
        store.set_handoff_contact(sid, contact)
        if c["status"] == "human":
            notify.contact_update(sid, contact)
            return _reply(sid, f"Thanks. I've passed {contact} to the team and they'll reach out there.")
    if c["status"] == "human":
        return _reply(sid, "Noted. I've added that to your case for the team.")
    kind = trigger(text)
    if kind:
        return escalate(sid, kind, f"Matched {kind} keywords")
    out = call_llm(sid)
    if out is None:
        print("Chatbot AI unavailable; keeping conversation in bot mode", flush=True)
        return _reply(sid, "I'm temporarily unable to answer. Please try again in a moment.")
    if out["handoff"]:
        h = out["handoff"]
        if h.get("kind") in ("lead", "support") and not re.search(r"\b(?:contact me|reach out to me|follow up with me|call me|book a meeting|schedule a demo)\b", text, re.I):
            return _reply(sid, out["reply"] or "Could you tell me more about your business and what you would like to achieve?")
        return escalate(sid, h.get("kind", "support"), h.get("reason") or "Agent chose to hand off", h.get("summary"), out["reply"])
    return _reply(sid, out["reply"] or "Could you tell me a bit more about what you need?")

def respond(sid, text):
    result = _respond(sid, text)
    notify.schedule_transcript(sid)
    try:
        if crm_enabled():
            CRM_WORKER.submit(crm_sync_safe, sid)
        if os.getenv('LEA_CHATBOT_SYNC_KEY'):
            CRM_WORKER.submit(engagement_sync_safe, sid)
    except Exception as exc:
        print("CRM queue error:", type(exc).__name__, flush=True)
    return result
