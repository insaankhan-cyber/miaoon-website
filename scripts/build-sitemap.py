
#!/usr/bin/env python3
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urlsplit, unquote, quote
from xml.etree import ElementTree as ET
import re

ROOT = Path(__file__).resolve().parents[1]
SITEMAP = ROOT / "sitemap.xml"
BASE = "https://www.miaoon.in"
NS = "http://www.sitemaps.org/schemas/sitemap/0.9"

ET.register_namespace("", NS)

EXCLUDED_DIRS = {
    "draft", "drafts", "admin", "static", "scripts",
    "seo-agent", "node_modules", "templates",
    "miaoon-support-agent", "private", "test", "tests"
}

EXCLUDED_FILES = {
    "blog-studio.html", "404.html", "preview.html",
    "admin.html", "login.html", "privacy-policy.html"
}


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.noindex = False
        self.canonical = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)

        if tag == "meta":
            name = (a.get("name") or "").lower()
            content = (a.get("content") or "").lower()

            if name in {"robots", "googlebot"}:
                if re.search(r"\b(noindex|none)\b", content):
                    self.noindex = True

        if tag == "link":
            rel = (a.get("rel") or "").lower().split()

            if "canonical" in rel:
                self.canonical = a.get("href")


def page_url(file):
    path = file.relative_to(ROOT).as_posix()

    if path == "index.html":
        return BASE + "/"

    if path.endswith("/index.html"):
        path = path[:-len("index.html")]

        if path.startswith("blog/"):
            path = path.rstrip("/")

    return BASE + "/" + quote(path, safe="/-")


def eligible(file):
    parts = file.relative_to(ROOT).parts

    if any(
        p.startswith(".") or p.lower() in EXCLUDED_DIRS
        for p in parts[:-1]
    ):
        return False

    if file.name.lower() in EXCLUDED_FILES:
        return False

    if re.search(r"\(\d+\)", file.name):
        return False

    return True


def main():
    urls = set()
    ranking_urls = set()
    excluded = 0

    for file in sorted(ROOT.rglob("*.html")):

        if not eligible(file):
            excluded += 1
            continue

        html = file.read_text(
            encoding="utf-8", errors="replace"
        )

        parser = PageParser()
        parser.feed(html)

        if parser.noindex:
            excluded += 1
            continue

        url = page_url(file)

        if parser.canonical:
            canonical = urlsplit(parser.canonical)

            if canonical.netloc and canonical.hostname not in {
                "miaoon.in", "www.miaoon.in"
            }:
                excluded += 1
                continue

            canonical_path = unquote(canonical.path)
            actual_path = unquote(urlsplit(url).path)

            if canonical_path.rstrip("/") != actual_path.rstrip("/"):
                excluded += 1
                print(f"Canonical mismatch: {file}")
                continue

        urls.add(url)

        if re.search(
            r"(^|/)(top-\d+-|best-)",
            file.relative_to(ROOT).as_posix(),
            re.I
        ):
            ranking_urls.add(url)

    if len(urls) < 20:
        raise SystemExit(
            "Too few valid URLs. Sitemap not overwritten."
        )

    root = ET.Element(f"{{{NS}}}urlset")

    for address in sorted(urls):
        entry = ET.SubElement(root, f"{{{NS}}}url")
        loc = ET.SubElement(entry, f"{{{NS}}}loc")
        loc.text = address

    ET.indent(root, space="  ")

    xml = ET.tostring(
        root,
        encoding="utf-8",
        xml_declaration=True
    )

    SITEMAP.write_bytes(xml)

    saved = {
        e.text for e in ET.parse(SITEMAP).getroot().findall(
            f".//{{{NS}}}loc"
        )
    }

    missing = ranking_urls - saved

    if missing:
        raise SystemExit(
            "Ranking blogs missing from sitemap: "
            + ", ".join(sorted(missing))
        )

    print(f"Total sitemap URLs: {len(saved)}")
    print(f"Ranking blog URLs: {len(ranking_urls)}")
    print(f"Excluded pages: {excluded}")

    for url in sorted(ranking_urls):
        print(f"Included ranking blog: {url}")

    print("Sitemap validation successful.")


if __name__ == "__main__":
    main()
