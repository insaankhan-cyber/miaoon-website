from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent.parent

FAVICON = '''
<link rel="icon" type="image/png" href="/favicon.png">
<link rel="apple-touch-icon" href="/favicon.png">
'''

updated = 0

for file in ROOT.rglob("*.html"):
    if ".git" in file.parts:
        continue

    content = file.read_text(encoding="utf-8")

    if 'href="/favicon.png"' in content:
        continue

    new_content = re.sub(
        r'(<head\b[^>]*>)',
        lambda m: m.group(1) + FAVICON,
        content,
        count=1,
        flags=re.IGNORECASE
    )

    if new_content != content:
        file.write_text(new_content, encoding="utf-8")
        updated += 1

print(f"Favicon added to {updated} HTML pages.")
