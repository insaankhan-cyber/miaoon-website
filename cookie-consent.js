(function () {
  'use strict';
  if (window.__miaoonConsentLoaded) return;
  window.__miaoonConsentLoaded = true;
  const KEY = 'miaoon_consent_v1';
  const MAX_AGE = 180 * 86400000;
  window.dataLayer = window.dataLayer || [];
  function gtag(){ window.dataLayer.push(arguments); }
  function signals(p) {
    return {analytics_storage:p.analytics?'granted':'denied', ad_storage:p.marketing?'granted':'denied', ad_user_data:p.marketing?'granted':'denied', ad_personalization:p.marketing?'granted':'denied'};
  }
  let saved = null;
  try { const p=JSON.parse(localStorage.getItem(KEY)); if(p && typeof p.analytics==='boolean' && typeof p.marketing==='boolean' && Date.now()-p.time<MAX_AGE && Date.now()>=p.time) saved=p; } catch(e) {}
  gtag('consent','default', signals(saved || {analytics:false,marketing:false}));
  function mount(){
    const host=document.createElement('div'); document.body.appendChild(host);
    const root=host.attachShadow({mode:'open'});
    root.innerHTML=`<style>
    :host{font:15px/1.5 system-ui,sans-serif;color:#fff} *{box-sizing:border-box} button,a,input{font:inherit} button{cursor:pointer} button:focus-visible,a:focus-visible,input:focus-visible{outline:3px solid #fff;outline-offset:3px} [hidden]{display:none!important}
    .panel{position:fixed;left:20px;bottom:20px;width:min(450px,calc(100vw - 40px));max-height:calc(100dvh - 40px);overflow:auto;background:#151515;color:#fff;border:1px solid #555;border-radius:16px;padding:22px;box-shadow:0 12px 50px #0007;z-index:2147483647} h2{margin:8px 0;font-size:23px;line-height:1.2} p{margin:10px 0;color:#ddd} .brand{color:#ff7869;font-weight:850;letter-spacing:2px} a{color:#ff9c90} .actions{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:16px} button{border-radius:8px;padding:10px 12px;border:1px solid #ff7869;background:transparent;color:#fff;font-weight:650} .primary{background:#ff7869;color:#151515} .link{width:100%;margin-top:8px;border:0;text-decoration:underline;color:#ddd} .prefs label{display:flex;gap:12px;align-items:center;padding:9px 0;border-bottom:1px solid #444} input{accent-color:#ff7869;width:20px;height:20px;flex:none} .reopen{position:fixed;bottom:12px;left:12px;background:#151515;color:#fff;font-size:12px;z-index:2147483646;padding:7px 10px} @media(max-width:480px){.panel{left:10px;bottom:10px;width:calc(100vw - 20px);padding:16px}}
    </style><section class="panel" role="region" aria-labelledby="heading" hidden><div class="brand">MIAOON.</div><h2 id="heading">Your privacy. Your choice.</h2><p>We use optional cookies to analyse website traffic and personalise advertising. Choose which cookies to allow.</p><a href="/privacy-policy.html">Privacy Policy</a><div class="actions"><button class="primary" id="accept">Accept All</button><button id="reject">Reject All</button></div><button class="link" id="manage" aria-expanded="false">Manage Preferences</button><div class="prefs" hidden><label><input type="checkbox" checked disabled> Essential (always active)</label><label><input id="analytics" type="checkbox"> Analytics</label><label><input id="marketing" type="checkbox"> Marketing</label><button class="primary" id="save" style="width:100%;margin-top:12px">Save Preferences</button></div></section><button class="reopen" hidden>Cookie settings</button>`;
    const $=s=>root.querySelector(s), panel=$('.panel'), prefs=$('.prefs'), reopen=$('.reopen'), manage=$('#manage');
    function show(){ panel.hidden=false; reopen.hidden=true; $('#analytics').checked=!!saved?.analytics; $('#marketing').checked=!!saved?.marketing; prefs.hidden=true; manage.setAttribute('aria-expanded','false'); }
    function choose(analytics,marketing){
      const previous=saved; saved={analytics,marketing,time:Date.now()};
      try{localStorage.setItem(KEY,JSON.stringify(saved));}catch(e){}
      gtag('consent','update',signals(saved));
      window.dataLayer.push({event:'miaoon_consent_update',miaoon_analytics_consent:analytics,miaoon_marketing_consent:marketing});
      panel.hidden=true; reopen.hidden=false; reopen.focus();
      // Reload after changing a stored preference so tags use the new default.
      if(previous && (previous.analytics!==analytics || previous.marketing!==marketing)) location.reload();
    }
    $('#accept').onclick=()=>choose(true,true); $('#reject').onclick=()=>choose(false,false);
    manage.onclick=()=>{prefs.hidden=!prefs.hidden;manage.setAttribute('aria-expanded',String(!prefs.hidden));};
    $('#save').onclick=()=>choose($('#analytics').checked,$('#marketing').checked);
    reopen.onclick=()=>{show();$('#accept').focus();};
    if(saved) reopen.hidden=false; else show();
  }
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',mount,{once:true}); else mount();
})();
