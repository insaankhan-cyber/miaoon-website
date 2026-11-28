from pathlib import Path
import re

GTM_ID = "GTM-PHGGWJQX"
ROOT = Path(__file__).resolve().parent.parent

CONSENT_CODE = '<script src="/cookie-consent.js"></script>\n'

HEAD_CODE = """
<!-- Google Tag Manager -->
<script>(function(w,d,s,l,i){w[l]=w[l]||[];
w[l].push({'gtm.start':new Date().getTime(),
event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';
j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;
f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','GTM-PHGGWJQX');</script>
<!-- End Google Tag Manager -->
"""

BODY_CODE = """
<!-- Google Tag Manager (noscript) -->
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-PHGGWJQX"
height="0" width="0" style="display:none;visibility:hidden"></iframe></noscript>
<!-- End Google Tag Manager (noscript) -->
"""

checked = 0
updated = 0
failed = []

# Verify consent script exists
if not (ROOT / "cookie-consent.js").is_file():
    raise SystemExit("ERROR: cookie-consent.js not found in repository root")

for path in sorted(ROOT.rglob("*.html")):
    relative = path.relative_to(ROOT)

    # Exclude private and internal pages
    if any(part.startswith(".") or part.lower() in {
        "miaoon-support-agent",
        "node_modules",
        "scripts",
        "templates",
        "admin"
    } for part in relative.parts):
        continue

    if path.name.lower() in {
        "admin.html",
        "blog-studio.html"
    }:
        continue

    html = path.read_text(encoding="utf-8")
    original = html
    checked += 1

    # Check existing GTM installation
    scripts = re.findall(
        r"<script\b[^>]*>.*?</script>",
        html, re.I | re.S
    )

    has_head = any(
        GTM_ID in s and "gtm.js" in s
        for s in scripts
    )

    has_body = bool(re.search(
        r'<iframe\b[^>]*ns\.html\?id=' + GTM_ID,
        html, re.I
    ))

    # Install GTM head code if missing
    if not has_head:
        html, count = re.subn(
            r"(<head\b[^>]*>)",
            lambda m: m.group(1) + HEAD_CODE,
            html,
            count=1,
            flags=re.I
        )

        if not count:
            failed.append(str(relative))
            continue

    # Install GTM body code if missing
    if not has_body:
        html, count = re.subn(
            r"(<body\b[^>]*>)",
            lambda m: m.group(1) + BODY_CODE,
            html,
            count=1,
            flags=re.I
        )

        if not count:
            failed.append(str(relative))
            continue

    # Remove existing consent script to prevent duplicates
    html = re.sub(
        r'<script\b[^>]*src=["\']/cookie-consent\.js["\'][^>]*>\s*</script>\r?\n?',
        '',
        html,
        flags=re.I
    )

    # Install consent script before GTM
    html, count = re.subn(
        r'(<head\b[^>]*>)\s*',
        lambda m: m.group(1) + '\n' + CONSENT_CODE,
        html,
        count=1,
        flags=re.I
    )

    if not count:
        failed.append(str(relative))
        continue

    # Save only if changes are required
    if html != original:
        path.write_text(html, encoding="utf-8")
        updated += 1
        print(f"Updated: {relative}")
    else:
        print(f"Already configured: {relative}")

print("----------------------------------------")
print(f"Pages checked: {checked}")
print(f"Pages updated: {updated}")
print(f"Pages failed: {len(failed)}")
print("----------------------------------------")

if failed:
    print("Failed pages:")
    print("\n".join(failed))
    raise SystemExit(1)

if checked == 0:
    raise SystemExit("No eligible HTML pages found")

print("GTM coverage: 100% of checked pages")
print("Cookie consent coverage: 100% of checked pages")
print("Cookie consent script installed before GTM")
