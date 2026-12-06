"""Run in website root after copying package files (preserves current HTML and sitemap)."""
from pathlib import Path
import re
from xml.etree import ElementTree as ET
root=Path(__file__).resolve().parent
services=[('seo-services','SEO Services','Organic rankings and qualified traffic.'),('answer-engine-optimization','Answer Engine Optimization','Clear answers to customer questions.'),('generative-engine-optimization','Generative Engine Optimization','Brand mentions and citations in AI responses.'),('ai-search-optimization','AI Search Optimization','An integrated SEO, AEO and GEO strategy.')]
block='''<!-- MIAOON_SEARCH_SERVICES_START -->
<section id="search-visibility-services" style="background:#fff;color:#18181b;padding:64px 24px;border-top:1px solid #eee"><div style="max-width:1120px;margin:auto"><p style="color:#c53732;font-weight:700;text-transform:uppercase;font-size:13px;letter-spacing:.08em">Digital Marketing</p><h2 style="color:#18181b;font-size:clamp(28px,4vw,42px);margin:8px 0 12px">Search &amp; AI Visibility</h2><p style="color:#52525b;margin-bottom:24px">Be discovered across search engines, direct answers and AI-generated recommendations.</p><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:14px">'''+''.join(f'<a href="/{slug}/" style="display:block;border:1px solid #e5e5e5;border-radius:10px;padding:20px;color:#18181b;text-decoration:none;background:#fff"><strong style="font-size:18px">{name} →</strong><p style="color:#52525b;margin:8px 0 0">{desc}</p></a>' for slug,name,desc in services)+'''</div></div></section>
<!-- MIAOON_SEARCH_SERVICES_END -->'''
pattern=r'<!-- MIAOON_SEARCH_SERVICES_START -->.*?<!-- MIAOON_SEARCH_SERVICES_END -->'
changes={}
for file,anchor in [('index.html',r'<section\b[^>]*\bid=["\']insights["\'][^>]*>'),('digital-marketing.html',r'<!-- Process -->')]:
    p=root/file
    s=p.read_text()
    if re.search(pattern,s,re.S): s=re.sub(pattern,lambda _:block,s,flags=re.S)
    else:
        m=re.search(anchor,s,re.I)
        if not m: raise SystemExit(f'Anchor missing in {file}; nothing changed.')
        s=s[:m.start()]+block+'\n'+s[m.start():]
    changes[p]=s
ns='http://www.sitemaps.org/schemas/sitemap/0.9'
ET.register_namespace('',ns)
p=root/'sitemap.xml'; tree=ET.parse(p); existing={x.text for x in tree.findall(f'.//{{{ns}}}loc')}
for slug,name,desc in services:
    if not (root/slug/'index.html').is_file(): raise SystemExit(f'Missing page: {slug}')
    url='https://www.miaoon.in/'+slug+'/'
    if url not in existing: ET.SubElement(ET.SubElement(tree.getroot(),f'{{{ns}}}url'),f'{{{ns}}}loc').text=url
for p,s in changes.items(): p.write_text(s)
tree.write(root/'sitemap.xml',encoding='utf-8',xml_declaration=True)
print('Updated homepage, Digital Marketing and sitemap. Four service pages linked.')
