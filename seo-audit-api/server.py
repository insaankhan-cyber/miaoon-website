"""Miaoon SEO audit proxy. Stdlib only: `python server.py`

Browsers cannot fetch other sites directly (CORS), so the audit page at
/seo-audit/ asks this service to fetch each URL and return status, headers
and HTML. All crawling logic stays in the browser; this service only fetches.

GET /fetch?url=<url>&method=GET|HEAD  ->  JSON {status, headers, finalUrl, redirected, body, timing}
GET /health
"""
import os, re, json, time, gzip, zlib, socket, ssl, ipaddress, http.client
from collections import defaultdict, deque
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, urlsplit, urljoin, parse_qs

ALLOWED = [o.strip() for o in os.getenv(
    "ALLOWED_ORIGINS",
    "https://miaoon.in,https://www.miaoon.in,http://localhost:8000,http://127.0.0.1:8000").split(",") if o.strip()]
RATE = int(os.getenv("RATE_PER_MIN", "400"))       # upstream fetches per IP per minute
MAX_BODY = int(os.getenv("MAX_BODY", str(2_000_000)))
MAX_REDIRECTS = 10
TIMEOUT = float(os.getenv("FETCH_TIMEOUT", "12"))
UA = "MiaoonSEOAudit/1.0 (+https://www.miaoon.in/seo-audit/)"
TEXTUAL = re.compile(r"html|xml|text/plain|json|octet-stream|gzip", re.I)
_hits = defaultdict(deque)


def limited(ip):
    q, now = _hits[ip], time.time()
    while q and now - q[0] > 60:
        q.popleft()
    q.append(now)
    return len(q) > RATE


class Blocked(Exception):
    pass


def resolve_public(host, port):
    """Resolve host and refuse anything that is not a public address (SSRF guard)."""
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise Blocked("Could not resolve the hostname")
    addrs = []
    for fam, _, _, _, sa in infos:
        ip = ipaddress.ip_address(sa[0])
        if not ip.is_global and os.getenv("ALLOW_PRIVATE") != "1":  # ALLOW_PRIVATE is for local testing only
            raise Blocked("That address is not a public website")
        addrs.append((fam, sa))
    if not addrs:
        raise Blocked("Could not resolve the hostname")
    return addrs[0]


class Pinned(http.client.HTTPConnection):
    """Connect to an already-validated IP (prevents DNS rebinding), keep Host/SNI as the hostname."""
    def __init__(self, host, port, addr, https, **kw):
        super().__init__(host, port, **kw)
        self._addr, self._https = addr, https

    def connect(self):
        fam, sa = self._addr
        s = socket.socket(fam, socket.SOCK_STREAM)
        s.settimeout(self.timeout)
        s.connect(sa)
        if self._https:
            s = ssl.create_default_context().wrap_socket(s, server_hostname=self.host)
        self.sock = s


def one_hop(url, method):
    p = urlsplit(url)
    if p.scheme not in ("http", "https") or not p.hostname:
        raise Blocked("Only http(s) URLs can be audited")
    port = p.port or (443 if p.scheme == "https" else 80)
    if port not in (80, 443, 8080, 8443) and os.getenv("ALLOW_PRIVATE") != "1":
        raise Blocked("Unsupported port")
    addr = resolve_public(p.hostname, port)
    conn = Pinned(p.hostname, port, addr, p.scheme == "https", timeout=TIMEOUT)
    path = (p.path or "/") + ("?" + p.query if p.query else "")
    t0 = time.time()
    conn.request(method, path, headers={
        "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,application/xml,*/*;q=0.8",
        "Accept-Encoding": "gzip, deflate", "Connection": "close"})
    resp = conn.getresponse()
    ttfb = int((time.time() - t0) * 1000)
    return conn, resp, ttfb, t0


def read_body(resp, ctype, url):
    raw = resp.read(MAX_BODY + 1)[:MAX_BODY]
    enc = (resp.getheader("content-encoding") or "").lower()
    try:
        if enc == "gzip":
            raw = gzip.decompress(raw)
        elif enc == "deflate":
            raw = zlib.decompress(raw)
        elif url.lower().split("?")[0].endswith(".gz") or "gzip" in ctype:
            raw = gzip.decompress(raw)
    except Exception:
        pass
    m = re.search(r"charset=([\w-]+)", resp.getheader("content-type") or "", re.I)
    for cs in ([m.group(1)] if m else []) + ["utf-8"]:
        try:
            return raw.decode(cs, errors="replace"), len(raw)
        except LookupError:
            continue
    return raw.decode("utf-8", errors="replace"), len(raw)


def fetch(url, method):
    redirected, cur = False, url
    for _ in range(MAX_REDIRECTS + 1):
        conn, resp, ttfb, t0 = one_hop(cur, method)
        try:
            loc = resp.getheader("location")
            if resp.status in (301, 302, 303, 307, 308) and loc:
                resp.read(0)
                nxt = urljoin(cur, loc).split("#")[0]
                redirected, cur = True, nxt
                continue
            ctype = (resp.getheader("content-type") or "").split(";")[0].strip().lower()
            body, size = "", 0
            if method == "GET" and TEXTUAL.search(ctype or "text/plain"):
                body, size = read_body(resp, ctype, cur)
            hdr = {k.lower(): v for k, v in resp.getheaders()
                   if k.lower() in ("content-type", "x-robots-tag", "content-length", "content-encoding", "server")}
            if body:
                hdr["content-length"] = str(size)
            return {
                "status": resp.status, "statusText": resp.reason or "", "headers": hdr,
                "finalUrl": cur, "redirected": redirected, "body": body,
                "timing": {"ttfb": ttfb, "total": int((time.time() - t0) * 1000)},
            }
        finally:
            conn.close()
    raise Blocked("Too many redirects")


class H(BaseHTTPRequestHandler):
    server_version = "MiaoonSEOAudit"

    def log_message(self, *a):
        pass

    def _send(self, code, obj):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        o = self.headers.get("Origin")
        if o and ("*" in ALLOWED or o in ALLOWED):
            self.send_header("Access-Control-Allow-Origin", o)
            self.send_header("Vary", "Origin")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.send_response(204)
        o = self.headers.get("Origin")
        if o and ("*" in ALLOWED or o in ALLOWED):
            self.send_header("Access-Control-Allow-Origin", o)
        self.send_header("Access-Control-Allow-Methods", "GET, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def _ip(self):
        if os.getenv("TRUST_PROXY", "1") == "1":
            return (self.headers.get("X-Forwarded-For") or "").split(",")[0].strip() or self.client_address[0]
        return self.client_address[0]

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/health":
            return self._send(200, {"ok": True})
        if u.path != "/fetch":
            return self._send(404, {"error": "Not found"})
        o = self.headers.get("Origin")
        if o and "*" not in ALLOWED and o not in ALLOWED:
            return self._send(403, {"error": "Origin not allowed"})
        if limited(self._ip()):
            return self._send(429, {"error": "Rate limit reached"})
        q = parse_qs(u.query)
        url = (q.get("url") or [""])[0]
        method = "HEAD" if (q.get("method") or ["GET"])[0].upper() == "HEAD" else "GET"
        if len(url) > 2048:
            return self._send(400, {"error": "URL too long"})
        try:
            return self._send(200, fetch(url, method))
        except Blocked as e:
            return self._send(200, {"error": str(e)})
        except (socket.timeout, TimeoutError):
            return self._send(200, {"error": "Timeout"})
        except (ssl.SSLError, ConnectionError, OSError, http.client.HTTPException) as e:
            return self._send(200, {"error": (str(e) or "Connection failed")[:120]})
        except Exception:
            return self._send(200, {"error": "Fetch failed"})


if __name__ == "__main__":
    port = int(os.getenv("PORT", "8001"))
    print(f"Miaoon SEO audit proxy on :{port}")
    ThreadingHTTPServer(("0.0.0.0", port), H).serve_forever()
