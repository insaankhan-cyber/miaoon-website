"""Move homepage search services below Services; map existing case studies."""
from pathlib import Path
import re
root=Path(__file__).resolve().parent
home=root/'index.html'
s=home.read_text()
pattern=r'<!-- MIAOON_SEARCH_SERVICES_START -->.*?<!-- MIAOON_SEARCH_SERVICES_END -->'
matches=list(re.finditer(pattern,s,re.S))
if len(matches)!=1: raise SystemExit('Expected exactly one homepage search services block.')
block=matches[0].group()
s=re.sub(pattern,'',s,flags=re.S)
# Locate the closing tag of the Services section, respecting nested sections.
start=re.search(r'<section\b[^>]*\bid=["\']services["\'][^>]*>',s,re.I)
if not start: raise SystemExit('Homepage Services section not found.')
depth=1
end=None
for tag in re.finditer(r'</?section\b[^>]*>',s[start.end():],re.I):
    depth+=-1 if tag.group().startswith('</') else 1
    if depth==0:
        end=start.end()+tag.end()
        break
if end is None: raise SystemExit('Services closing section not found.')
s=s[:end]+'\n'+block+'\n'+s[end:]
changes={home:s}
cases={
 'seo-services':('Verve Analytics','Search-led content strategy','Miaoon developed a repeatable content research, writing and distribution system for Verve Analytics, built around real search demand and audience questions. The project demonstrates our approach to organic discoverability and content authority.','verve-analytics.html'),
 'answer-engine-optimization':('Verve Analytics','Audience-question-led content','The Verve Analytics project used editorial planning based on audience questions and search demand. This is a relevant foundation for answer-first content, although the original project does not report dedicated AEO results.','verve-analytics.html'),
 'generative-engine-optimization':('Solstice Retail','Consistent brand identity and messaging','Miaoon aligned Solstice Retail’s brand identity, voice and digital touchpoints to improve consistency. This demonstrates a foundational principle of GEO: clear, consistent brand information. The original project did not measure AI citations.','solstice-retail.html'),
 'ai-search-optimization':('Verve Analytics','Content-led search visibility','The Verve Analytics project combined research, editorial planning and distribution to establish industry authority and support organic discovery. These capabilities underpin an integrated AI search strategy; AI-specific visibility was not measured in this case study.','verve-analytics.html')}
for slug,(name,title,desc,url) in cases.items():
    p=root/slug/'index.html'
    if not (root/url).is_file(): raise SystemExit('Missing case study: '+url)
    html=p.read_text()
    pat=r'<section\b[^>]*class=["\']case-callout["\'][^>]*>.*?</section>'
    if len(re.findall(pat,html,re.S))!=1: raise SystemExit('Expected one case study section in '+str(p))
    # Retain the existing insights link instead of removing a useful internal link.
    old=re.search(pat,html,re.S).group()
    insight=re.search(r'<p><a href="[^"]+">Explore our related insights →</a></p>',old)
    additional=insight.group() if insight else ''
    block=f'''<section class="case-callout"><div class="container"><div class="case-card fade-in-up"><div class="case-card-visual"><span>{name.replace(' ','<br>',1)}</span></div><div class="case-card-body"><div class="tag">Related Case Study</div><h3>{name} — {title}</h3><p>{desc}</p><p><a href="/{url}">View case study →</a></p>{additional}</div></div></div></section>'''
    changes[p]=re.sub(pat,lambda _:block,html,flags=re.S)
for p,html in changes.items(): p.write_text(html)
print('Homepage section moved below Services; four existing case-study links mapped.')
