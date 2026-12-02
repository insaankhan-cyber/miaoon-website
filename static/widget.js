
(()=>{
  'use strict';

  if(document.getElementById('miaoon-launcher')) return;

  const API = new URL(
    document.currentScript?.src ||
    'https://miaoon-support-agent.onrender.com/widget.js'
  ).origin;

  const sessionKey = 'miaoon-support-sid';

  function newSessionId(){
    try {
      return 'miaoon_' + crypto.randomUUID().replaceAll('-','');
    } catch {
      return 'miaoon_' + Date.now().toString(36) +
        Math.random().toString(36).slice(2,12);
    }
  }

  function saveSessionId(value){
    try {
      sessionStorage.setItem(sessionKey,value);
    } catch {}
  }

  let sid;

  try {
    sid = sessionStorage.getItem(sessionKey);

    if(!/^[A-Za-z0-9_-]{8,64}$/.test(sid || '')){
      sid = newSessionId();
      saveSessionId(sid);
    }
  } catch {
    sid = newSessionId();
  }

  const css = document.createElement('style');

  css.textContent = `
    #miaoon-prechat { padding:16px; overflow-y:auto; flex:1; }
    #miaoon-prechat label { display:block; margin:8px 0; font-size:13px; }
    #miaoon-prechat input:not([type=checkbox]) { display:block; width:100%; padding:8px; border:1px solid #ccc; border-radius:7px; font:inherit; }
    #miaoon-prechat button { width:100%; padding:10px; background:#eb6b5e; color:#fff; border:0; border-radius:8px; cursor:pointer; font-weight:bold; }
    #miaoon-prechat-error { color:#a22; font-size:12px; }
    #miaoon-launcher {
      position:fixed;
      bottom:22px;
      right:22px;
      width:62px;
      height:62px;
      border-radius:50%;
      border:0;
      z-index:2147483645;
      background:#181818;
      color:#fff;
      font-size:27px;
      box-shadow:0 8px 30px #0004;
      cursor:pointer;
    }

    #miaoon-chat {
      position:fixed;
      bottom:98px;
      right:22px;
      width:min(380px,calc(100vw - 24px));
      height:min(550px,calc(100dvh - 120px));
      display:none;
      flex-direction:column;
      overflow:hidden;
      border-radius:18px;
      z-index:2147483645;
      background:#fff;
      color:#222;
      box-shadow:0 10px 40px #0003;
      font:14px/1.5 Arial,Helvetica,sans-serif;
    }

    #miaoon-chat * {
      box-sizing:border-box;
    }

    #miaoon-head {
      background:#181818;
      color:white;
      padding:16px 18px;
      font-weight:bold;
      font-size:17px;
      display:flex;
      align-items:center;
      justify-content:space-between;
      gap:12px;
    }

    #miaoon-head-actions {
      display:flex;
      align-items:center;
      gap:12px;
    }

    #miaoon-restart,
    #miaoon-close {
      background:none;
      border:0;
      color:white;
      cursor:pointer;
      display:inline-flex;
      align-items:center;
      justify-content:center;
      padding:3px;
    }

    #miaoon-restart {
      font-size:19px;
      line-height:1;
    }

    #miaoon-close {
      font-size:22px;
      line-height:1;
    }

    #miaoon-restart:disabled {
      opacity:.45;
      cursor:not-allowed;
    }

    #miaoon-restart:focus-visible,
    #miaoon-close:focus-visible {
      outline:2px solid #e96855;
      outline-offset:3px;
      border-radius:4px;
    }

    #miaoon-messages {
      flex:1;
      min-height:0;
      overflow-y:auto;
      padding:15px;
      display:flex;
      flex-direction:column;
      gap:10px;
    }

    .miaoon-msg {
      max-width:88%;
      padding:10px 13px;
      white-space:pre-wrap;
      overflow-wrap:anywhere;
      border-radius:13px;
    }

    .miaoon-msg.user {
      align-self:flex-end;
      background:#191919;
      color:white;
    }

    .miaoon-msg.bot,
    .miaoon-msg.human {
      align-self:flex-start;
      background:#f2f1f0;
    }

    .miaoon-msg.human {
      border-left:3px solid #e96855;
    }

    #miaoon-form {
      display:flex;
      gap:8px;
      border-top:1px solid #eee;
      padding:12px;
    }

    #miaoon-input {
      flex:1;
      min-width:0;
      border:1px solid #ddd;
      border-radius:9px;
      padding:10px 12px;
      font:inherit;
    }

    #miaoon-send {
      border:0;
      border-radius:9px;
      padding:10px 14px;
      color:white;
      background:#e96855;
      font:inherit;
      cursor:pointer;
    }

    #miaoon-send:disabled {
      opacity:.5;
    }

    #miaoon-foot {
      font-size:10px;
      color:#777;
      text-align:center;
      padding:0 12px 8px;
    }
  `;

  document.head.append(css);

  const launch = document.createElement('button');
  launch.id = 'miaoon-launcher';
  launch.type = 'button';
  launch.textContent = '✦';
  launch.setAttribute('aria-label','Open Miaoon support chat');

  const chat = document.createElement('section');

  chat.id = 'miaoon-chat';
  chat.setAttribute('aria-label','Miaoon support chat');

  chat.innerHTML = `
    <div id="miaoon-head">
      <span>✦ Miaoon AI & Live Support</span>

      <div id="miaoon-head-actions">
        <button
          id="miaoon-restart"
          type="button"
          aria-label="Restart chat"
          title="Start a new chat"
        >↻</button>

        <button
          id="miaoon-close"
          type="button"
          aria-label="Close chat"
          title="Close chat"
        >×</button>
      </div>
    </div>

    <form id="miaoon-prechat">
      <strong>Welcome to Miaoon</strong>
      <div>Tell us a little about yourself to start chatting.</div>
      <label>Name<input name="full_name" autocomplete="name" maxlength="100" required></label>
      <label>Email<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
      <label>Phone number<input name="phone" type="tel" autocomplete="tel" maxlength="32" required></label>
      <label>Company name<input name="company" autocomplete="organization" maxlength="150" required></label>
      <label>Website (optional)<input name="website" autocomplete="url" maxlength="200" placeholder="example.com"></label>
      <label><input name="privacy" type="checkbox" required> I agree to share my details and chat with Miaoon for service and enquiry follow-up. <a href="https://www.miaoon.in/privacy-policy.html" target="_blank" rel="noopener noreferrer">Privacy policy</a></label>
      <button type="submit">Start Chat</button>
      <div id="miaoon-prechat-error" role="alert"></div>
    </form>
    <div id="miaoon-messages" aria-live="polite"></div>

    <form id="miaoon-form">
      <input
        id="miaoon-input"
        aria-label="Your message"
        maxlength="1000"
        placeholder="How can we help?"
        required
      >

      <button id="miaoon-send" type="submit">Send</button>
    </form>

    <div id="miaoon-foot">
      AI assistant · Chats are stored for service and follow-up. Avoid sharing sensitive details. <a href="https://www.miaoon.in/privacy-policy.html" target="_blank" rel="noopener noreferrer">Privacy policy</a>
    </div>
  `;

  document.body.append(launch,chat);

  const $ = s => chat.querySelector(s);
  const messages = $('#miaoon-messages');

  let ready = false;
  function showStage() {
    $('#miaoon-prechat').style.display = ready ? 'none' : 'block';
    messages.style.display = ready ? '' : 'none';
    $('#miaoon-form').style.display = ready ? '' : 'none';
  }
  try { ready = sessionStorage.getItem('miaoon-prechat-ready') === sid; } catch {}
  $('#miaoon-prechat').onsubmit = async e => {
    e.preventDefault();
    if(busy) return;
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    delete data.privacy;
    busy = true;
    const btn = form.querySelector('button');
    btn.disabled = true;
    $('#miaoon-prechat-error').textContent = '';
    try {
      const r = await fetch(`${API}/api/prechat`, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...data, sid, privacy_acknowledged:true})});
      if(!r.ok) throw Error('Please check your details or try again shortly.');
      ready = true;
      try { sessionStorage.setItem('miaoon-prechat-ready',sid); } catch {}
      form.reset();
      showStage();
      $('#miaoon-input').focus();
    } catch(err) { $('#miaoon-prechat-error').textContent = err.message || 'Unable to connect. Please try again.'; }
    finally { busy = false; btn.disabled = false; }
  };
  showStage();
  let open = false;
  let last = 0;
  let busy = false;
  let viewGeneration = 0;

  const welcome =
    'Hi! I’m Miaoon’s AI assistant. How can I help you today?';

  function add(text,role){
    const d = document.createElement('div');

    d.className = 'miaoon-msg ' + role;
    d.textContent = text;

    messages.append(d);
    messages.scrollTop = messages.scrollHeight;

    return d;
  }

  function toggle(v){
    open = v;

    chat.style.display = v ? 'flex' : 'none';

    launch.textContent = v ? '×' : '✦';

    launch.setAttribute(
      'aria-label',
      v ? 'Close Miaoon support chat' :
      'Open Miaoon support chat'
    );

    if(v) (ready ? $('#miaoon-input') : $('#miaoon-prechat input')).focus();
  }

  launch.onclick = () => toggle(!open);

  $('#miaoon-close').onclick = () => toggle(false);

  // RESTART CHAT
  $('#miaoon-restart').onclick = () => {
    if(busy) return;

    sid = newSessionId();
    saveSessionId(sid);
    ready = false;
    $('#miaoon-prechat').reset();
    showStage();

    last = 0;
    viewGeneration++;

    messages.replaceChildren();

    $('#miaoon-input').value = '';

    add(welcome,'bot');

    $('#miaoon-prechat input').focus();
  };

  function record(m){
    if(!m || !m.id || m.id <= last) return;

    last = m.id;

    add(
      m.text,
      m.role === 'user' ? 'user' :
      m.role === 'human' ? 'human' : 'bot'
    );
  }

  async function history(){
    const requestedSid = sid;
    const generation = viewGeneration;

    try {
      const r = await fetch(
        `${API}/api/history?sid=${encodeURIComponent(requestedSid)}`,
        {cache:'no-store'}
      );

      if(
        !r.ok ||
        generation !== viewGeneration ||
        requestedSid !== sid
      ) return;

      const d = await r.json();

      for(const m of d.messages || []){
        record(m);
      }

    } catch {}
  }

  async function poll(){
    const requestedSid = sid;
    const generation = viewGeneration;
    const after = last;

    try {
      const r = await fetch(
        `${API}/api/poll?sid=${encodeURIComponent(requestedSid)}&after=${after}`,
        {cache:'no-store'}
      );

      if(
        !r.ok ||
        generation !== viewGeneration ||
        requestedSid !== sid
      ) return;

      const d = await r.json();

      for(const m of d.messages || []){
        record(m);
      }

    } catch {}
  }

  $('#miaoon-form').onsubmit = async e => {
    e.preventDefault();

    if(busy || !ready) return;

    const input = $('#miaoon-input');
    const msg = input.value.trim();

    if(!msg) return;

    busy = true;

    $('#miaoon-send').disabled = true;
    $('#miaoon-restart').disabled = true;

    input.value = '';

    const requestSid = sid;
    const generation = viewGeneration;

    add(msg,'user');

    let pending = add('Thinking…','bot');

    try {
      const r = await fetch(`${API}/api/chat`,{
        method:'POST',
        headers:{
          'Content-Type':'application/json'
        },
        body:JSON.stringify({
          sid:requestSid,
          message:msg
        })
      });

      if(!r.ok){
        throw Error('HTTP ' + r.status);
      }

      const d = await r.json();

      if(
        generation !== viewGeneration ||
        requestSid !== sid
      ) return;

      pending.textContent =
        d.reply || 'Your message has been received.';

      // Refresh IDs to prevent duplicate bot messages.
      const h = await fetch(
        `${API}/api/history?sid=${encodeURIComponent(requestSid)}`,
        {cache:'no-store'}
      );

      if(
        h.ok &&
        generation === viewGeneration &&
        requestSid === sid
      ){
        const x = await h.json();

        last = Math.max(
          last,
          ...(x.messages || []).map(m => m.id || 0)
        );
      }

    } catch {
      if(
        generation === viewGeneration &&
        requestSid === sid
      ){
        pending.textContent =
          'Unable to connect. Please email hello@miaoon.in.';
      }

    } finally {
      busy = false;

      $('#miaoon-send').disabled = false;
      $('#miaoon-restart').disabled = false;

      messages.scrollTop = messages.scrollHeight;
    }
  };

  add(welcome,'bot');

  if(ready) history().then(()=>{});

  setInterval(()=>{
    if(open && ready && !busy) poll();
  },4500);

})();
