#!/usr/bin/env python3
"""Make the header "Miaoon" logo link to the homepage on every page.
Run from the repo root. Safe to run repeatedly."""
import pathlib
import re

HEADER = re.compile(r"<header\b[^>]*>.*?</header>", re.S | re.I)
PLAIN_LOGO = re.compile(r'(<div class="logo">)\s*(miaoon)\s*(</div>)', re.I)
LINK = (r'\1<a href="/" aria-label="Miaoon homepage" '
        r'style="color:inherit;text-decoration:none;">\2</a>\3')

changed = 0
for page in pathlib.Path(".").rglob("*.html"):
    html = page.read_bytes().decode("utf-8", errors="surrogateescape")
    # Only touch the header, so footer logos stay as they are.
    new = HEADER.sub(lambda m: PLAIN_LOGO.sub(LINK, m.group(0)), html)
    if new != html:
        page.write_bytes(new.encode("utf-8", errors="surrogateescape"))
        changed += 1
print(f"Linked the header logo on {changed} page(s).")
