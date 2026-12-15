'use strict';
// Self-contained phone control page (no external resources). The access token
// comes from the page path and is sent as a header with every request.
const {phoneText}=require('./remote_language');
const mapLinks=require('./map_links');

function html(language='en'){
const {markup,literal}=phoneText(language);
const HTML=`<!doctype html>
<html lang="${language==='de'?'de':'en'}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="dark"><meta name="theme-color" content="#050608"><title>${markup("Beem-Net phone remote","BMW Browser – Fernbedienung")}</title>
<style>
:root{--bg:#050608;--card:#101318;--field:#1d2228;--line:#373e46;--text:#f5f6f8;--muted:#adb6c1;--accent:#ff906f;--warn:#ffbc8e;--ok:#7be0b5}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;background:var(--bg);color:var(--text);font:16px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:12px 14px calc(24px + env(safe-area-inset-bottom))}
main[inert]{visibility:hidden}
#pairing{position:fixed;top:40%;width:100%;text-align:center;padding:18px}
header{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin:4px 0 12px}
header h1{font-size:18px;margin:0;flex:1}
#phone-display{margin-left:auto}
.dot{width:10px;height:10px;border-radius:50%;background:var(--muted)}.dot.on{background:var(--ok)}.dot.off{background:var(--warn)}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:14px;margin-bottom:14px}
.card h2{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--accent);margin:0 0 10px;font-weight:600}
.page{font-size:14px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-bottom:8px}
.page b{color:var(--text);font-weight:600}
.row{display:flex;gap:8px;flex-wrap:wrap}.row>*{flex:1 1 74px;min-width:0;overflow-wrap:anywhere}
input,textarea,select{width:100%;background:var(--field);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:12px;font:inherit;font-size:17px}
::placeholder{color:var(--muted);opacity:1}
textarea{min-height:76px;resize:vertical}
button{background:var(--field);color:var(--text);border:1px solid var(--line);border-radius:6px;padding:11px 12px;font:inherit;font-weight:600;min-height:44px}
button.primary{background:#9e3021;border-color:#d3513a}button:active{background:#41201c;border-color:var(--accent)}button:disabled{opacity:.45}
.screen{position:relative;border-radius:6px;overflow:hidden;background:#000;touch-action:none;aspect-ratio:var(--screen-ratio,10/3);min-height:90px}
.screen img{display:block;width:100%;height:100%;object-fit:contain;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.screen .hint{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:14px;text-align:center;padding:16px}
.ripple{position:absolute;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;border:2px solid var(--accent);pointer-events:none;animation:r .45s ease-out forwards}
@keyframes r{from{opacity:1;transform:scale(.4)}to{opacity:0;transform:scale(1.6)}}
.tabs{display:flex;flex-direction:column;gap:6px}.tab{text-align:left;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.tab.active{border-color:var(--accent)}
label.check{display:flex;min-height:36px;align-items:center;gap:8px;color:var(--muted);font-size:14px;margin-top:8px}label.check input{width:22px;height:22px;flex-shrink:0;accent-color:#9e3021}
#toast{position:fixed;left:50%;bottom:calc(18px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#262b32;border:1px solid var(--line);padding:10px 16px;border-radius:6px;font-size:14px;opacity:0;transition:opacity .2s;pointer-events:none;max-width:90vw}
#toast.show{opacity:1}
.small{font-size:13px;color:var(--muted);margin:6px 0 0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(orientation:landscape) and (max-height:620px){
  main{max-width:none;padding:4px max(8px,env(safe-area-inset-right)) calc(14px + env(safe-area-inset-bottom)) max(8px,env(safe-area-inset-left))}
  header{margin:0 0 4px}
  #screen-panel{border:0;padding:0;background:transparent}
  #screen-panel h2,#screen-instructions{display:none}
  #page{margin-bottom:4px}
  .screen{max-height:calc(100vh - 120px);max-height:calc(100dvh - 120px - env(safe-area-inset-bottom))}
  .screen-nav{flex-wrap:nowrap}
}
@media(prefers-reduced-motion:reduce){.ripple{animation:none}#toast{transition:none}}
</style></head><body><div id="pairing" role="status">${markup("Connecting…","Verbinde …")}</div><main inert>
<header><span id="dot" class="dot"></span><h1>Beem-Net</h1><span id="status" class="small" style="margin:0">${markup("Connecting…","Verbinde …")}</span><button id="phone-display" class="primary" disabled>${markup("Use phone display","Handybildschirm nutzen")}</button></header>

<section class="card" id="screen-panel"><h2>${markup("Screen","Bildschirm")}</h2>
<div class="page" id="page">–</div>
<div class="screen" id="screen" tabindex="0" role="application" aria-label="${markup("Control the page on iDrive","Webseite im Fahrzeug steuern")}"><img id="shot" alt="" draggable="false"><div class="hint" id="hint">${markup("No preview yet. Open Beem-Net on iDrive.","Noch kein Bild. Den Browser im iDrive öffnen.")}</div></div>
<div class="row screen-nav" style="margin-top:8px"><button data-op="back">${markup("‹ Back","‹ Zurück")}</button><button data-op="forward">${markup("Forward ›","Vor ›")}</button><button data-op="reload">${markup("Reload","Neu laden")}</button><button id="type-shortcut">${markup("Type","Tippen")}</button><button data-op="mediaToggle">${markup("Play / Pause","Wiedergabe / Pause")}</button></div>
<label class="small" for="pointermode">${markup("Screen gesture","Bildschirm-Geste")}</label><select id="pointermode"><option value="scroll">${markup("Tap and scroll","Tippen und scrollen")}</option><option value="drag">${markup("Drag or select text","Ziehen / Text markieren")}</option><option value="double">${markup("Double-click","Doppelklick")}</option><option value="context">${markup("Right-click","Rechtsklick")}</option></select>
<p class="small" id="screen-instructions">${markup("Scroll at the point you touch. Choose Drag or select text to move items or select text.","Scrollen wirkt an der berührten Stelle. Zum Markieren oder Verschieben „Ziehen“ wählen.")}</p>
<div class="row" style="margin-top:8px"><button data-scroll="-300">${markup("▲ Up","▲ Hoch")}</button><button data-scroll="300">${markup("▼ Down","▼ Runter")}</button></div>
<div class="row" style="margin-top:8px"><button data-scroll-x="-300">${markup("‹ Left","‹ Links")}</button><button data-scroll-x="300">${markup("Right ›","Rechts ›")}</button></div>
</section>

<details class="card" id="maps-panel">
<summary>${markup("Maps & traffic","Karten & Verkehr")}</summary>
<label class="small" for="area">${markup("Area · City and country or coordinates","Gebiet · Stadt und Land oder Koordinaten")}</label>
<input id="area" maxlength="120" autocomplete="off" placeholder="Paris, France">
<label class="small" for="destination">${markup("Destination in this area (optional)","Ziel in diesem Gebiet (optional)")}</label>
<input id="destination" maxlength="200" autocomplete="off">
<p class="small">${markup("Open a local map on iDrive","Lokale Karte auf iDrive öffnen")}</p>
<div class="row"><button id="car-waze" disabled>Waze Live Map</button><button id="car-google" disabled>Google Maps</button></div>
<p class="small">${markup("Start navigation on this phone","Navigation auf diesem Handy starten")}</p>
<div class="row"><button class="primary" id="drive-waze" disabled>Waze</button><button id="drive-google" disabled>Google Maps</button></div>
<p class="small">${markup("Confirm the destination in the app. For police alerts where available, choose Settings → Alerts and reports → Reports → Police in Waze.","Ziel in der App bestätigen. Wenn verfügbar, in Waze Einstellungen → Warnungen und Meldungen → Meldungen → Polizei wählen.")}</p>
</details>

<section class="card"><h2>${markup("Send a link","Link senden")}</h2>
<input id="url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${markup("Address or search term","Adresse oder Suchbegriff")}">
<div class="row" style="margin-top:8px"><button id="open" class="primary">${markup("Open","Öffnen")}</button><button id="newtab">${markup("Open in new tab","In neuem Tab")}</button></div>
</section>

<section class="card"><h2 id="texttitle">${markup("Enter text","Text eingeben")}</h2>
<textarea id="text" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${markup("Tap the field in the screen preview, then type here","Erst im Bild das Eingabefeld antippen, dann hier tippen")}"></textarea>
<input id="secret" type="password" autocomplete="current-password" placeholder="${markup("Password","Passwort")}" style="display:none">
<input id="structured" type="date" style="display:none" aria-label="${markup("Date or time for the selected field","Datum oder Zeit für das ausgewählte Feld")}">
<label class="check" id="mask-option"><input id="mask" type="checkbox"> ${markup("Hide text as a password","Eingabe als Passwort verbergen")}</label>
<label class="check" id="replace-option"><input id="replace" type="checkbox"> ${markup("Replace existing text","Vorhandenen Text ersetzen")}</label>
<label class="check" id="enter-option"><input id="enter" type="checkbox"> ${markup("Press Enter after sending","Danach Enter senden")}</label>
<div class="row" style="margin-top:8px"><button id="sendtext" class="primary">${markup("Send","Senden")}</button><button id="cleartext">${markup("Clear field","Feld leeren")}</button></div>
<div class="row" style="margin-top:8px"><button data-key="Tab">${markup("Next field","Nächstes Feld")}</button><button data-key="Backspace">⌫</button><button data-key="Enter">Enter</button></div>
<div class="row" style="margin-top:8px"><button data-key="Home">${markup("Home","Anfang")}</button><button data-key="End">${markup("End","Ende")}</button><button data-key="Delete">${markup("Delete","Entfernen")}</button><button data-key="Escape">Esc</button></div>
<div class="row" style="margin-top:8px"><button data-key="ArrowLeft">←</button><button data-key="ArrowUp">↑</button><button data-key="ArrowDown">↓</button><button data-key="ArrowRight">→</button></div>
<div class="row"><label class="check"><input id="mod-shift" type="checkbox"> Shift</label><label class="check"><input id="mod-ctrl" type="checkbox"> Ctrl</label><label class="check"><input id="mod-alt" type="checkbox"> Alt</label><label class="check"><input id="mod-meta" type="checkbox"> Meta</label></div>
<div class="row" style="margin-top:8px"><button data-shortcut="a">${markup("Select all","Alles markieren")}</button><button data-shortcut="c">${markup("Copy","Kopieren")}</button><button data-shortcut="v">${markup("Paste","Einfügen")}</button><button data-shortcut="x">${markup("Cut","Ausschneiden")}</button></div>
<p class="small">${markup("Copy and Paste use Beem-Net’s clipboard on iDrive. To send text from your phone, type above.","Kopieren und Einfügen verwenden die Zwischenablage des Browsers im Fahrzeug. Text vom Handy oben eingeben.")}</p>
</section>

<section class="card"><h2>Tabs</h2><div class="tabs" id="tabs"></div></section>
<p class="small">${markup("The remote works on the car’s Wi-Fi or hotspot. It disconnects after 30 minutes of inactivity.","Die Verbindung bleibt nur im WLAN des Fahrzeugs bzw. Hotspots und endet nach 30 Minuten ohne Nutzung.")}</p>
</main><div id="toast" role="status"></div>
<script>
(function(){
var token=location.pathname.split('/')[2]||'',state={},tabsKey='',pageKey='',shotURL=null,lastPoint=null,frameBusy=false,frameETag='',frameTimer=null,displayBusy=false;
var $=function(id){return document.getElementById(id)};
function modifiers(ev){return ev?{ctrl:!!ev.ctrlKey,alt:!!ev.altKey,meta:!!ev.metaKey,shift:!!ev.shiftKey}:{ctrl:$('mod-ctrl').checked,alt:$('mod-alt').checked,meta:$('mod-meta').checked,shift:$('mod-shift').checked}}
function toast(t){var e=$('toast');e.textContent=t;e.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(function(){e.classList.remove('show')},2600)}
var stopped=false,paused=true,verified=false,cycle=0,pollTimer=null;
var main=document.querySelector('main'),expired=${literal("Connection expired. Open a new QR code in Beem-Net.","Verbindung abgelaufen – am Browser einen neuen QR-Code anzeigen.")};
function current(id){return !stopped&&!paused&&!document.hidden&&id===cycle}
function request(path,options,checking){
  var id=cycle;
  if(!current(id)||!verified&&!checking)return Promise.reject(new Error('inactive'));
  options=options||{};options.headers=Object.assign({'X-Remote-Token':token},options.headers||{});options.cache='no-store';
  return fetch(path,options).then(function(r){
    if(!current(id))throw new Error('inactive');
    if(r.status===401||r.status===404){stop(expired);throw new Error('expired')}
    return r.json().then(function(j){
      if(!current(id))throw new Error('inactive');
      if(!r.ok)throw new Error(j.error||${literal("Request failed","Fehler")});
      return j
    })
  })
}
window.mguRemoteRequest=request;
function api(path,body){return request(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:undefined)}
function clearFrame(){
  if(shotURL){$('shot').removeAttribute('src');URL.revokeObjectURL(shotURL);shotURL=null}
  frameETag='';$('hint').style.display='flex'
}
function pauseRemote(){
  if(paused)return;
  paused=true;verified=false;cycle++;
  clearTimeout(frameTimer);clearTimeout(pollTimer);clearTimeout(screen.hoverTimer);
  frameBusy=false;displayBusy=false;start=null;lastPoint=null;scrollPending=null;
  main.setAttribute('inert','');clearFrame();$('secret').value='';
  if($('web-auth-password'))$('web-auth-password').value='';
  $('phone-display').disabled=true;$('toast').classList.remove('show');
  $('pairing').textContent=${literal("Checking connection…","Verbindung wird geprüft …")};$('pairing').hidden=false;
}
function resumeRemote(){if(paused&&!stopped&&!document.hidden){paused=false;poll()}}
function stop(t){pauseRemote();stopped=true;$('pairing').textContent=t;$('dot').className='dot off';$('status').textContent=${literal("Disconnected","Getrennt")}}
function act(m,ok){if(!verified)return Promise.resolve();return api('/api/action',m).then(function(j){if(j.state)render(j.state);if(ok)toast(ok);refreshFrame();return j}).catch(function(e){if(e.message!=='expired'&&e.message!=='inactive')toast(e.message);return {ok:false}})}
function render(s){
  if(!verified||!current(cycle))return;
  if((s.displayRevision||0)<(state.displayRevision||0))s=Object.assign({},s,{displayRevision:state.displayRevision,phoneDisplay:state.phoneDisplay});
  state=s;var on=s.running&&s.foreground;
  $('dot').className='dot '+(on?'on':'off');
  $('status').textContent=!s.foreground?${literal("Open Beem-Net on iDrive","Browser im iDrive öffnen")}:s.phoneDisplay?${literal("iDrive picture paused","Fahrzeugbild pausiert")}:s.loading?${literal("Loading…","Lädt …")}:${literal("Connected","Verbunden")};
  var display=$('phone-display');display.disabled=displayBusy||!on||stopped;
  display.textContent=s.phoneDisplay?${literal("Show on iDrive","Im Fahrzeug anzeigen")}:${literal("Use phone display","Handybildschirm nutzen")};
  var view=s.viewport;if(view&&view.width>0&&view.height>0)$('screen').style.setProperty('--screen-ratio',view.width+' / '+view.height);
  var nextPage=JSON.stringify([s.title,s.url]);
  if(nextPage!==pageKey){pageKey=nextPage;
  $('page').textContent='';var b=document.createElement('b');b.textContent=s.title||${literal("New tab","Neuer Tab")};$('page').appendChild(b);
  if(s.url)$('page').appendChild(document.createTextNode('  '+s.url.replace(/^https:\\/\\//,'')));
  }
  var pw=!!s.password||$('mask').checked,structured=['date','time','month','week','datetime-local'].indexOf(s.type)>=0;
  $('secret').style.display=pw&&!structured?'block':'none';$('text').style.display=!pw&&!structured?'block':'none';$('structured').style.display=structured?'block':'none';
  $('mask-option').style.display=structured||s.password?'none':'flex';$('replace-option').style.display=structured?'none':'flex';$('enter-option').style.display=structured?'none':'flex';
  if(structured&&$('structured').getAttribute('data-field-type')!==s.type){$('structured').setAttribute('data-field-type',s.type);$('structured').type=s.type;$('structured').step='any';$('structured').placeholder=s.type==='week'?${literal("YYYY-Www","JJJJ-Www")}:s.type==='month'?${literal("YYYY-MM","JJJJ-MM")}:s.type==='time'?'HH:MM':s.type==='date'?${literal("YYYY-MM-DD","JJJJ-MM-TT")}:${literal("YYYY-MM-DDTHH:MM","JJJJ-MM-TTTHH:MM")};$('structured').value=''}
  $('texttitle').textContent=structured?${literal("Enter a date or time","Datum oder Zeit eingeben")}:pw?${literal("Enter password","Passwort eingeben")}:s.editable?${literal("Text for the selected field","Text für das ausgewählte Feld")}:${literal("Enter text","Text eingeben")};
  // Preserve keyboard focus and taps while the periodic state poll runs.
  var nextTabs=JSON.stringify(s.tabs||[]);
  if(nextTabs===tabsKey)return;
  tabsKey=nextTabs;
  var list=$('tabs');list.innerHTML='';(s.tabs||[]).forEach(function(t){var e=document.createElement('button');e.className='tab'+(t.active?' active':'');e.textContent=(t.title||t.url||${literal("New tab","Neuer Tab")});e.onclick=function(){act({op:'selectTab',id:t.id})};list.appendChild(e)});
  if(!(s.tabs||[]).length){var p=document.createElement('p');p.className='small';p.textContent=${literal("No open tabs.","Keine offenen Tabs.")};list.appendChild(p)}
}
function poll(){
  var id=cycle;
  if(!current(id))return;
  request('/api/state',null,true).then(function(s){
    if(!current(id))return;
    var opening=!verified;
    verified=true;render(s);
    if(opening){main.removeAttribute('inert');$('pairing').hidden=true;refreshFrame()}
  }).catch(function(){
    if(current(id)&&!verified)$('pairing').textContent=${literal("Cannot reach Beem-Net. Check Wi-Fi and open phone control on iDrive.","Beem-Net nicht erreichbar. WLAN prüfen und Handy-Steuerung in iDrive öffnen.")}
  }).then(function(){if(current(id))pollTimer=setTimeout(poll,1500)})
}
function refreshFrame(){
  var id=cycle;
  if(!verified||!current(id)||frameBusy)return;clearTimeout(frameTimer);frameBusy=true;
  var headers={'X-Remote-Token':token,'X-Remote-Visible':'1'};if(frameETag)headers['If-None-Match']=frameETag;
  fetch('/api/frame',{headers:headers,cache:'no-store'}).then(function(r){
    if(!current(id))return;
    if(r.status===200)return r.blob().then(function(b){if(!current(id))return;frameETag=r.headers.get('ETag')||'';var u=URL.createObjectURL(b);$('shot').src=u;if(shotURL)URL.revokeObjectURL(shotURL);shotURL=u;$('hint').style.display='none'});
    if(r.status===204)clearFrame();
    if(r.status===401||r.status===404)stop(expired);
  }).catch(function(){}).then(function(){if(!current(id))return;frameBusy=false;frameTimer=setTimeout(refreshFrame,state.phoneDisplay?70:130)});
}
document.addEventListener('visibilitychange',function(){if(document.hidden)pauseRemote();else resumeRemote()});
window.addEventListener('pagehide',pauseRemote);
window.addEventListener('pageshow',resumeRemote);
$('phone-display').onclick=function(){
  if(displayBusy||!state.running||!state.foreground)return;
  displayBusy=true;$('phone-display').disabled=true;
  act({op:'phoneDisplay',enabled:!state.phoneDisplay}).then(function(){displayBusy=false;render(state)});
};
$('type-shortcut').onclick=function(){
  var field=$('structured').style.display!=='none'?$('structured'):$('secret').style.display!=='none'?$('secret'):$('text');
  field.focus();field.scrollIntoView({block:'center'});
};
// The default gesture scrolls. Explicit drag mode sends native held-button
// events for text selection, sliders, maps and authored draggable controls.
var screen=$('screen'),start=null;
var scrollPending=null,scrollWork=null;
function queueScroll(message){
  if(stopped||!state.running||!state.foreground)return;
  var clamp=function(n){return Math.max(-1000,Math.min(1000,n))};
  if(scrollPending&&scrollPending.url===state.url&&scrollPending.message.x===message.x&&scrollPending.message.y===message.y){
    scrollPending.message.delta=clamp(scrollPending.message.delta+message.delta);
    scrollPending.message.deltaX=clamp(scrollPending.message.deltaX+message.deltaX);
  }else{message.delta=clamp(message.delta);message.deltaX=clamp(message.deltaX);scrollPending={message:message,url:state.url}}
  if(scrollWork)return;
  function drain(){
    var next=scrollPending;scrollPending=null;
    if(!next||next.url!==state.url||!state.foreground)return;
    return act(next.message).then(drain);
  }
  scrollWork=Promise.resolve().then(drain).then(function(){scrollWork=null});
}
function pos(ev){var img=$('shot'),r=img.getBoundingClientRect(),nw=img.naturalWidth||1,nh=img.naturalHeight||1,s=Math.min(r.width/nw,r.height/nh),w=nw*s,h=nh*s,ox=r.left+(r.width-w)/2,oy=r.top+(r.height-h)/2;
  return {x:(ev.clientX-ox)/w,y:(ev.clientY-oy)/h,px:ev.clientX-r.left,py:ev.clientY-r.top,h:h}}
function inside(p){return p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1}
function clamped(p){return{x:Math.max(0,Math.min(1,p.x)),y:Math.max(0,Math.min(1,p.y))}}
screen.addEventListener('contextmenu',function(ev){ev.preventDefault()});
screen.addEventListener('dragstart',function(ev){ev.preventDefault()});
screen.addEventListener('pointerdown',function(ev){if(start||!ev.isPrimary||!state.running||!state.foreground||!$('shot').naturalWidth)return;var p=pos(ev);if(!inside(p))return;start=p;start.id=ev.pointerId;start.last=start.py;start.lastX=start.px;start.moved=false;start.mode=$('pointermode').value;start.points=[clamped(start)];lastPoint=clamped(start);screen.setPointerCapture(ev.pointerId)});
screen.addEventListener('pointermove',function(ev){if(!start||start.id!==ev.pointerId)return;var p=pos(ev);if(Math.abs(p.py-start.py)>10||Math.abs(p.px-start.px)>10)start.moved=true;
  if(start.mode==='drag'){if(start.points.length<63)start.points.push(clamped(p));return}
  if(start.mode==='scroll'&&start.moved){var dy=start.last-p.py,dx=start.lastX-p.px;if(Math.abs(dy)>=16||Math.abs(dx)>=16){start.last=p.py;start.lastX=p.px;var vh=(state.viewport&&state.viewport.height)||384;queueScroll({op:'scroll',delta:Math.round(dy*vh/p.h),deltaX:Math.round(dx*vh/p.h),x:lastPoint.x,y:lastPoint.y,modifiers:modifiers()})}}});
screen.addEventListener('pointerup',function(ev){if(!start||start.id!==ev.pointerId)return;var p=pos(ev),s=start;start=null;
  if(s.mode==='drag'&&s.moved){s.points.push(clamped(p));act({op:'drag',points:s.points,options:{modifiers:modifiers()}});return}
  if(s.mode==='scroll'&&s.moved){var vh=(state.viewport&&state.viewport.height)||384,dy=Math.round((s.last-p.py)*vh/p.h),dx=Math.round((s.lastX-p.px)*vh/p.h);if(dx||dy)queueScroll({op:'scroll',delta:dy,deltaX:dx,x:lastPoint.x,y:lastPoint.y,modifiers:modifiers()});return}
  if(!s.moved&&inside(p)){var d=document.createElement('div');d.className='ripple';d.style.left=p.px+'px';d.style.top=p.py+'px';screen.appendChild(d);setTimeout(function(){d.remove()},500);
    var id=cycle;
    Promise.resolve(scrollWork).then(function(){if(current(id))return act({op:'tap',x:p.x,y:p.y,options:{button:s.mode==='context'?'right':'left',clickCount:s.mode==='double'?2:1,modifiers:modifiers()}})}).then(function(){setTimeout(function(){if(current(id))api('/api/state').then(render).catch(function(){})},180)})}});
screen.addEventListener('pointercancel',function(ev){if(start&&start.id===ev.pointerId)start=null});
window.addEventListener('resize',function(){start=null});
screen.addEventListener('wheel',function(ev){
  if(!state.running||!state.foreground||!$('shot').naturalWidth)return;
  var p=pos(ev);if(!inside(p))return;ev.preventDefault();
  var height=state.viewport&&state.viewport.height||384,scale=ev.deltaMode===1?24:ev.deltaMode===2?height:height/p.h;
  queueScroll({op:'scroll',delta:Math.round(ev.deltaY*scale),deltaX:Math.round(ev.deltaX*scale),x:p.x,y:p.y,modifiers:modifiers(ev)});
},{passive:false});
screen.addEventListener('keydown',function(ev){if(ev.key==='Unidentified')return;ev.preventDefault();act({op:'key',key:ev.key,modifiers:modifiers(ev)})});
screen.addEventListener('pointermove',function(ev){if(start||ev.pointerType!=='mouse')return;var p=pos(ev);if(p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1){lastPoint=clamped(p);clearTimeout(screen.hoverTimer);screen.hoverTimer=setTimeout(function(){act({op:'hover',x:p.x,y:p.y,modifiers:modifiers()})},40)}});
var mapLinks=${mapLinks.toString()};
function chosenArea(){return mapLinks($('area').value,$('destination').value)}
$('area').oninput=$('destination').oninput=function(){
  var valid=!!chosenArea();
  ['car-waze','car-google','drive-waze','drive-google'].forEach(function(id){$(id).disabled=!valid});
};
['waze','google'].forEach(function(app){
  $('car-'+app).onclick=function(){
    var links=chosenArea();if(!links||stopped)return;
    act({op:'open',url:links[app+'Map'],newTab:true},${literal("Opened on iDrive","Im Fahrzeug geöffnet")});
  };
  $('drive-'+app).onclick=function(){
    var links=chosenArea();if(!links)return;
    var a=document.createElement('a');a.href=links[app];a.rel='noreferrer noopener';a.target='_blank';
    document.body.appendChild(a);a.click();a.remove();
  };
});
function openURL(newTab){var v=$('url').value.trim();if(!v)return toast(${literal("Enter an address","Bitte eine Adresse eingeben")});act({op:'open',url:v,newTab:newTab},${literal("Opened on iDrive","Im Fahrzeug geöffnet")}).then(function(j){if(j&&j.ok)$('url').value=''})}
$('open').onclick=function(){openURL(false)};$('newtab').onclick=function(){openURL(true)};
$('url').addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();openURL(false)}});
$('mask').onchange=function(){if($('mask').checked){$('secret').value=$('text').value;$('text').value=''}else if(!state.password){$('text').value=$('secret').value;$('secret').value=''}render(state)};
$('sendtext').onclick=function(){var structured=['date','time','month','week','datetime-local'].indexOf(state.type)>=0,f=structured?$('structured'):state.password||$('mask').checked?$('secret'):$('text'),v=f.value;if(!v)return toast(${literal("Enter a value","Bitte einen Wert eingeben")});var message=structured?{op:'fillStructured',value:v}:{op:'text',text:v,replace:$('replace').checked,enter:$('enter').checked};act(message,state.password||$('mask').checked?${literal("Password sent","Passwort übertragen")}:${literal("Input sent","Eingabe übertragen")}).then(function(j){if(j&&j.ok)f.value=''})};
$('cleartext').onclick=function(){var structured=['date','time','month','week','datetime-local'].indexOf(state.type)>=0;act(structured?{op:'fillStructured',value:''}:{op:'text',text:'',replace:true},${literal("Field cleared","Feld geleert")})};
Array.prototype.forEach.call(document.querySelectorAll('[data-op]'),function(b){b.onclick=function(){act({op:b.getAttribute('data-op')})}});
Array.prototype.forEach.call(document.querySelectorAll('[data-key]'),function(b){b.onclick=function(){act({op:'key',key:b.getAttribute('data-key'),modifiers:modifiers()})}});
Array.prototype.forEach.call(document.querySelectorAll('[data-shortcut]'),function(b){b.onclick=function(){act({op:'key',key:b.getAttribute('data-shortcut'),modifiers:{ctrl:true}})}});
Array.prototype.forEach.call(document.querySelectorAll('[data-scroll],[data-scroll-x]'),function(b){b.onclick=function(){var m={op:'scroll',delta:Number(b.getAttribute('data-scroll')||0),deltaX:Number(b.getAttribute('data-scroll-x')||0),modifiers:modifiers()};if(lastPoint){m.x=lastPoint.x;m.y=lastPoint.y}queueScroll(m)}});
resumeRemote();
})();
</script></body></html>`;
return require('./remote_features').inject(HTML,markup,literal);
}
module.exports={html};
