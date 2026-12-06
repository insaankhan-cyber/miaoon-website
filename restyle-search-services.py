from pathlib import Path
import re
root=Path.cwd()
template=(root/'digital-marketing.html').read_text()
def grab(pattern, text):
    m=re.search(pattern,text,re.S|re.I)
    if not m: raise ValueError('Missing expected markup: '+pattern[:90])
    return m.group(1)
style=grab(r'(<style\b[^>]*>.*?</style>)',template)
fonts='\n'.join(re.findall(r'<link\b[^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>',template))
header=grab(r'(<header\b[^>]*>.*?</header>)',template)
footer=grab(r'(<footer\b[^>]*>.*?</footer>)',template)
scripts=template[template.lower().index('</footer>')+len('</footer>'):]
cta=grab(r'(<section\b[^>]*\bid="cta"[^>]*>.*?</section>)',template)
# Root-relative URLs and current homepage section IDs.
def links(s):
    for old,new in {'expertise':'services','projects':'work','workflow':'approach','cta':'contact','pricing':'contact'}.items():
        s=s.replace('href="index.html#'+old+'"','href="/#'+new+'"')
    return s.replace('href="index.html','href="/')
header,footer=links(header),links(footer)
extra='''<style>
.search-faq details{border-bottom:1px solid var(--border);padding:20px 0;color:var(--text)}
.search-faq summary{font-weight:600;cursor:pointer}
.search-faq details p{color:var(--text-light);margin-top:12px;line-height:1.8}
.search-related .expertise-card{display:block;text-decoration:none;color:var(--text)}
.search-related .expertise-card:hover h3{color:var(--primary)}
.search-cta-link{display:inline-block;margin-top:28px;position:relative;z-index:2;color:#fff;background:#E53935;border-radius:6px;padding:12px 22px;text-decoration:none;font-weight:700}
.breadcrumb{flex-wrap:wrap}
@media(prefers-reduced-motion:reduce){.fade-in-up{opacity:1!important;transform:none!important;animation:none!important}}
</style>'''
pages={'seo-services':'SEO Services','answer-engine-optimization':'Answer Engine Optimization (AEO)','generative-engine-optimization':'Generative Engine Optimization (GEO)','ai-search-optimization':'AI Search Optimization'}
outputs={}
for slug,name in pages.items():
    p=root/slug/'index.html'; s=p.read_text()
    if '<!-- MIAOON_INNER_STYLE_V1 -->' in s: continue
    head=grab(r'(<head\b[^>]*>.*?</head>)',s)
    head=re.sub(r'<link\b[^>]*href="/search-visibility\.css"[^>]*>','',head)
    head=head.replace('</head>',fonts+'\n'+style+'\n'+extra+'\n</head>')
    body_prefix=grab(r'(<body\b[^>]*>.*?)<header\b',s)
    h1=grab(r'<h1>(.*?)</h1>',s); lead=grab(r'<p class="lead">(.*?)</p>',s)
    overview=grab(r'<h2>What is .*?</h2>(.*?)</section>',s)
    services=grab(r'<h2>What our services include</h2><div class="grid">(.*?)</div></section>',s)
    cards=services.replace('<article class="tile">','<article class="expertise-card fade-in-up">')
    steps=grab(r'<h2>Our process</h2>(.*?)</section>',s)
    rows=''
    for n,t in re.findall(r'<div class="step"><b>(.*?)</b><span>(.*?)</span></div>',steps,re.S):
        rows+=f'<div class="process-row fade-in-up"><div class="process-num">{n}</div><div><h3>{t}</h3></div></div>'
    metrics=grab(r'<h2>How we measure success</h2><p>(.*?)</p>',s)
    example=grab(r'<h3>Illustrative use case</h3>(.*?)</section>',s)
    faq=grab(r'<h2>Frequently asked questions</h2>(.*?)</section>',s)
    related=grab(r'<h2>Explore related services</h2><div class="grid">(.*?)</div></section>',s)
    related=re.sub(r'<a class="tile" href="([^"]+)">(.*?)</a>',r'<a class="expertise-card fade-in-up" href="\1"><h3>\2</h3></a>',related)
    newcta=re.sub(r'<h2>.*?</h2>','<h2>Make your next search strategy count.</h2>',cta,flags=re.S)
    newcta=re.sub(r'<p>.*?</p>',"<p>Tell us about your business, audience and growth goals. We'll identify the right starting point.</p>",newcta,count=1,flags=re.S)
    newcta=re.sub(r'href="[^"]+"(?= class="cta-btn")','href="/#contact"',newcta).replace('Get in Touch','Talk to Miaoon')
    content=f'''<!-- MIAOON_INNER_STYLE_V1 -->
<div class="scroll-progress"></div>{header}
<main>
<section class="page-hero"><div class="container"><div class="breadcrumb"><a href="/">Home</a><span class="sep">/</span><a href="/digital-marketing.html">Digital Marketing</a><span class="sep">/</span><span class="current">{name}</span></div><div class="page-hero-eyebrow">Search &amp; AI Visibility</div><h1>{h1}</h1><p class="lead">{lead}</p><a class="search-cta-link" href="/#contact">Discuss your visibility strategy →</a></div></section>
<section class="overview"><div class="container"><div class="overview-grid"><div class="overview-text fade-in-up"><h2>What is {name}?</h2>{overview}</div><div class="stat-box fade-in-up"><div class="stat-item"><div class="stat-number">Measure</div><div class="stat-label">{metrics}</div></div></div></div></div></section>
<section class="expertise" style="background:#141414"><div class="container"><div class="section-header"><h2>What's Included</h2><p>Focused deliverables aligned with your business objectives.</p></div><div class="expertise-grid">{cards}</div></div></section>
<section class="process-section"><div class="container"><div class="section-header"><h2>Our Process</h2><p>A structured path from discovery to measurable results.</p></div><div class="process-list">{rows}</div></div></section>
<section class="case-callout"><div class="container"><div class="case-card fade-in-up"><div class="case-card-visual"><span>Illustrative<br>Use Case</span></div><div class="case-card-body"><div class="tag">Example engagement</div><h3>{name}</h3>{example}</div></div></div></section>
<section class="process-section search-faq"><div class="container"><div class="section-header"><h2>Frequently Asked Questions</h2></div><div class="process-list">{faq}</div></div></section>
<section class="expertise search-related" style="background:#141414"><div class="container"><div class="section-header"><h2>Explore Related Services</h2></div><div class="expertise-grid">{related}</div></div></section>
{newcta}</main>{footer}{scripts}'''
    outputs[p]='<!DOCTYPE html>\n<html lang="en">\n'+head+body_prefix+content
for p,s in outputs.items(): p.write_text(s)
print(f'Restyled {len(outputs)} service pages using current Digital Marketing template.')
