'use strict';
// Render the exact paired-phone HTML in real Chromium at mobile dimensions.
// An authored loopback service records only fixture actions; no accounts used.
const fs=require('fs'),os=require('os'),path=require('path'),http=require('http'),zlib=require('zlib'),assert=require('assert');
const backend=process.env.MGU_BROWSER_BACKEND||path.resolve(__dirname,'../src'),Browser=require(backend+'/browser_session'),Page=require(backend+'/remote_page'),PNG=require(backend+'/png_frame');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-phone-input-')),engine=new Browser({binary:process.env.MGU_BROWSER_BINARY||'/usr/bin/chromium',profileRoot:root,gate:{check:()=>({allowed:true})},viewport:{width:640,height:700}}),actions=[],sockets=new Set(),errors=[];let b=engine,phoneTarget=null,fail=false,frameRequests=0,conditionalFrames=0;
const state={running:true,foreground:true,phoneDisplay:false,displayRevision:0,editable:true,password:false,type:'text',multiline:false,url:'https://example.test/',title:'Authored phone input fixture',viewport:{width:960,height:288},tabs:[{id:'first',active:true,title:'Example'}],files:{downloads:[]}};
let scrollInFlight=0,maxScrollInFlight=0;
function remove(dir){for(const n of fs.readdirSync(dir)){const f=path.join(dir,n),s=fs.lstatSync(f);if(s.isDirectory()&&!s.isSymbolicLink())remove(f);else fs.unlinkSync(f);}fs.rmdirSync(dir);}
function image(){const chunk=(name,data)=>{const type=Buffer.from(name),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(PNG.crc(Buffer.concat([type,data])));return Buffer.concat([head,type,data,tail]);};const h=Buffer.alloc(13);h.writeUInt32BE(960);h.writeUInt32BE(288,4);h[8]=8;h[9]=2;const rows=Buffer.alloc((960*3+1)*288,42);for(let y=0;y<288;y++)rows[y*(960*3+1)]=0;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',zlib.deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);}
let stateRequests=0,holdState=false,releaseState=null,expired=false;
const png=image(),server=http.createServer((req,res)=>{
 if(req.url==='/r/audit-token'){res.writeHead(200,{'Content-Type':'text/html'});res.end(Page.html());return;}
 if(req.url==='/api/state'){
    stateRequests++;
    assert.equal(req.headers['x-remote-token'],'audit-token');
    const send=()=>{res.writeHead(expired?401:200,{'Content-Type':'application/json'});res.end(JSON.stringify(expired?{}:state));};
    if(holdState)releaseState=send;else send();
    return;
 }
 if(req.url==='/api/frame'){frameRequests++;if(req.headers['if-none-match']==='"fixture1"'){conditionalFrames++;res.writeHead(304,{ETag:'"fixture1"'});res.end();}else{res.writeHead(200,{'Content-Type':'image/png',ETag:'"fixture1"'});res.end(png);}return;}
 if(req.url==='/api/action'){let body='';req.on('data',x=>body+=x);req.on('end',()=>{
    const m=JSON.parse(body);assert.equal(req.headers['x-remote-token'],'audit-token');actions.push(m);
    if(m.op==='phoneDisplay'){state.phoneDisplay=m.enabled;state.displayRevision++;}
    const reply=()=>{res.writeHead(fail?409:200,{'Content-Type':'application/json'});res.end(JSON.stringify(fail?{error:'Authored rejection'}:{ok:true,state}));fail=false;};
    if(m.op==='scroll'){scrollInFlight++;maxScrollInFlight=Math.max(maxScrollInFlight,scrollInFlight);setTimeout(()=>{scrollInFlight--;reply();},90);}else reply();
 });return;}res.writeHead(404);res.end();
});server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const value=async expression=>{const r=await b.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error('Authored phone UI evaluation failed');return r.result.value;};
async function until(fn,label){for(let i=0;i<120;i++){if(await fn())return;await pause(25);}throw Error(label);}
async function rect(selector){return value('(()=>{const e=document.querySelector('+JSON.stringify(selector)+');e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height};})()');}
async function click(selector){const r=await rect(selector);await b.tap(r.x+r.w/2,r.y+r.h/2);}
(async()=>{try{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));await engine.start('');
 // The phone is an independent browser, not the MGU's managed viewport.
 // Give its real target the production native input helpers and document
 // generation guards, while the MGU navigation coordinator owns only its tab.
 await pause(50);await until(()=>!engine.nativeViewportReapply,'Launcher viewport did not settle');
 const created=await engine.pipe.send('Target.createTarget',{url:'about:blank',background:false});phoneTarget=created.targetId;const attached=await engine.pipe.send('Target.attachToTarget',{targetId:phoneTarget,flatten:true});
 b=Object.create(engine);Object.assign(b,{session:attached.sessionId,target:phoneTarget,mainFrame:phoneTarget,activeTab:'phone-fixture',tabs:[{id:'phone-fixture',session:attached.sessionId,target:phoneTarget,mainFrame:phoneTarget}],viewport:{width:414,height:700},pageGeneration:0,inputFrameGeneration:0,inputQueue:Promise.resolve(),_events:Object.create(null),inspectInput(){},scheduleCookieCheckpoint(){}});
 engine.pipe.on('event',event=>{if(event.sessionId!==b.session)return;if(event.method==='Runtime.exceptionThrown')errors.push('uncaught-script-error');if(event.method==='Runtime.executionContextsCleared')b.inputFrameGeneration++;if(event.method==='Page.frameNavigated'&&!event.params.frame.parentId){b.pageGeneration++;b.mainFrame=event.params.frame.id;}});
 await b.send('Page.enable');await b.send('Runtime.enable');await b.send('Emulation.setFocusEmulationEnabled',{enabled:true});await b.send('Emulation.setDeviceMetricsOverride',{width:414,height:700,deviceScaleFactor:1,mobile:true});await b.send('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/r/audit-token'});await until(()=>value('document.readyState==="complete"'),'Phone document did not finish its initial navigation');await b.send('Page.bringToFront');
 await until(()=>value('document.querySelector("#status")&&document.querySelector("#status").textContent==="Connected"&&document.querySelector("#shot").naturalWidth===960'),'Phone UI did not render its active preview');assert.equal(await value('document.title'),'Beem-Net phone remote');
 await b.send('Emulation.setDeviceMetricsOverride',{width:844,height:390,deviceScaleFactor:1,mobile:true,screenOrientation:{type:'landscapePrimary',angle:90}});
 b.viewport={width:844,height:390};
 assert(await value('document.getElementById("drive-waze").disabled'));
 await value('(()=>{const q=document.getElementById("area");q.value="Paris, France";q.dispatchEvent(new Event("input"));document.getElementById("car-waze").click();return true;})()');
 await until(()=>actions.some(a=>a.op==='open'),'Phone did not send the selected area');
 assert.deepEqual(actions.find(a=>a.op==='open'),{op:'open',url:'https://www.waze.com/live-map/directions?q=Paris%2C%20France',newTab:true});
 const landscape=await value('(()=>{const r=document.querySelector("#screen").getBoundingClientRect();return {w:r.width,h:r.height,y:r.y};})()');
 assert(landscape.w>=800&&landscape.y<100&&landscape.y+landscape.h<=390,'Landscape makes the preview the main, fully visible part of the layout');
 assert(await value('document.documentElement.scrollWidth<=innerWidth'),'Landscape fits without sideways scrolling');
 await click('#phone-display');await until(()=>value('document.querySelector("#phone-display").textContent==="Show on iDrive"'),'Phone takeover control did not switch');
 assert(state.phoneDisplay&&await value('document.querySelector("#shot").naturalWidth===960'),'The live picture stays on the phone during takeover');
 await value('(()=>{const s=document.querySelector("#screen"),r=s.getBoundingClientRect();const burst=()=>{for(let i=0;i<15;i++)s.dispatchEvent(new WheelEvent("wheel",{clientX:r.x+r.width/2,clientY:r.y+r.height/2,deltaY:20,cancelable:true}));};burst();setTimeout(burst,25);return true;})()');
 await until(()=>actions.filter(a=>a.op==='scroll').length>=2&&scrollInFlight===0,'Both preview wheel bursts reached iDrive');
 assert.equal(maxScrollInFlight,1);assert.equal(actions.filter(a=>a.op==='scroll').length,2,'Fast wheel input waits behind the current request and coalesces');
 await click('#phone-display');await until(()=>value('document.querySelector("#phone-display").textContent==="Use phone display"'),'Returning the display did not restore the toggle');assert.equal(state.phoneDisplay,false);
 await b.send('Emulation.setDeviceMetricsOverride',{width:414,height:700,deviceScaleFactor:1,mobile:true,screenOrientation:{type:'portraitPrimary',angle:0}});
 b.viewport={width:414,height:700};
 assert.deepEqual(await value('({lang:document.documentElement.lang,gesture:document.querySelector("#pointermode option").textContent,send:document.querySelector("#sendtext").textContent,find:document.querySelector("#web-find-status").textContent})'),{lang:'en',gesture:'Tap and scroll',send:'Send',find:'Find is closed.'});
 await value('document.querySelector(".tab").focus();true');
 state.loading=true;
 await until(()=>value('document.querySelector("#status").textContent==="Loading…"'),'Phone state poll did not finish');
 assert(await value('document.activeElement===document.querySelector(".tab")'),'Polling must retain tab focus');
 state.loading=false;
 await value('document.querySelector("#text").focus();true');await b.text('fixture draft');fail=true;await click('#sendtext');await until(()=>actions.some(a=>a.op==='text'),'Text action was not sent');await pause(50);assert.equal(await value('document.querySelector("#text").value'),'fixture draft','Rejected actions must preserve unsent phone text');
 await click('#replace');await click('#sendtext');await until(()=>value('document.querySelector("#text").value===""'),'Successful text action did not clear its draft');assert(actions.filter(a=>a.op==='text').some(a=>a.replace===true));
 await click('#mod-shift');await click('[data-key="Delete"]');await until(()=>actions.some(a=>a.op==='key'&&a.key==='Delete'),'Special key action missing');assert(actions.some(a=>a.op==='key'&&a.key==='Delete'&&a.modifiers.shift));await click('[data-shortcut="a"]');await until(()=>actions.some(a=>a.op==='key'&&a.key==='a'&&a.modifiers.ctrl),'Native select-all shortcut missing');
 await value('document.querySelector("#pointermode").value="drag";true');const r=await rect('#screen');await b.drag([{x:r.x+r.w*0.2,y:r.y+r.h*0.5},{x:r.x+r.w*0.8,y:r.y+r.h*0.5}]);await until(()=>actions.some(a=>a.op==='drag'),'Native drag path missing');const drag=actions.find(a=>a.op==='drag');assert(drag.points.length>=2&&drag.points.length<=64&&drag.points.every(p=>p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1));
 await value('document.querySelector("#pointermode").value="double";true');await click('#screen');await until(()=>actions.some(a=>a.op==='tap'&&a.options.clickCount===2),'Double click action missing');
 state.password=true;state.type='password';await until(()=>value('document.querySelector("#secret").style.display==="block"&&document.querySelector("#text").style.display==="none"'),'Focused password must use a masked phone input');assert.equal(await value('document.querySelector("#secret").type'),'password');state.password=false;
 state.type='date';await until(()=>value('document.querySelector("#structured").style.display==="block"'),'Structured date input missing');await value('document.querySelector("#structured").focus();true');await b.fillStructured('2026-11-08');await click('#sendtext');await until(()=>actions.some(a=>a.op==='fillStructured'&&a.value==='2026-11-08'),'Structured native field action missing');
 state.find={active:true,found:true};
 state.files={downloads:[{id:'sample',name:'Beispiel.txt',received:1024,state:'completed'}]};
 state.auth={id:'auth-test',origin:'https://example.test',realm:'Beispielseite'};
 await until(()=>value('document.querySelector("#web-auth-title").textContent==="Website sign-in"&&!document.querySelector("#web-auth").hidden&&document.querySelector("#web-find-status").textContent==="Match found."&&document.querySelector("#web-downloads").textContent.includes("Beispiel.txt · 1 KiB · Completed")'),'English runtime labels did not render');
 assert.equal(await value('document.querySelector("#web-auth-realm").textContent'),'Beispielseite','Website text keeps its original language');
 state.auth=null;state.find=null;state.files={downloads:[]};
 await until(()=>value('document.querySelector("#web-auth").hidden'),'Auth fixture did not close');
 await until(()=>conditionalFrames>0,'Phone preview did not reuse ETag for an unchanged frame');assert.equal(errors.length,0,'Phone UI must have no uncaught JavaScript errors');assert(await value('document.documentElement.scrollWidth<=innerWidth'),'Phone controls must fit the mobile width');
 await value('document.querySelector("#texttitle").scrollIntoView({block:"start"});true');const fields=await b.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.MGU_PHONE_FIELDS_SCREENSHOT||'/tmp/mgu-remote-input-fields.png',Buffer.from(fields.data,'base64'));
 await value('scrollTo(0,0);true');const shot=await b.send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(process.env.MGU_PHONE_SCREENSHOT||'/tmp/mgu-remote-input-mobile.png',Buffer.from(shot.data,'base64'));
 // Simulate the page lifecycle independently of the test machine's window manager.
 const hidden=flag=>value('(()=>{Object.defineProperty(document,"hidden",{value:'+flag+',configurable:true});document.dispatchEvent(new Event("visibilitychange"));return true;})()');
 await value('document.querySelector("#secret").value="fixture";document.querySelector("#web-auth-password").value="fixture";true');
 await hidden(true);
 assert(await value('document.querySelector("main").inert&&!document.querySelector("#shot").hasAttribute("src")&&!document.querySelector("#secret").value&&!document.querySelector("#web-auth-password").value'));
 await pause(180);
 const before=[stateRequests,frameRequests,actions.length];
 await value('document.querySelector("#open").click();document.querySelector("#web-find-next").click();true');
 await pause(1600);
 assert.deepEqual([stateRequests,frameRequests,actions.length],before,'Hidden phone does not poll or issue commands');
 holdState=true;await hidden(false);
 await until(()=>!!releaseState,'No session check on return');
 assert.equal(frameRequests,before[1],'No preview until the pairing is checked');
 await hidden(true);holdState=false;releaseState();await pause(180);
 assert.equal(frameRequests,before[1],'Late state reply cannot reopen a hidden phone');
 await hidden(false);
 await until(()=>value('!document.querySelector("main").inert&&document.querySelector("#shot").naturalWidth===960'),'Verified phone did not resume');
 await hidden(true);expired=true;await hidden(false);
 await until(()=>value('document.querySelector("#pairing").textContent.includes("new QR code")'),'Expired QR did not require a fresh pairing');
 assert(await value('document.querySelector("main").inert&&!document.querySelector("#shot").hasAttribute("src")'));
 assert.equal(errors.length,0);
 console.log('REMOTE_INPUT_PAGE_RESULT '+JSON.stringify({success:true,viewport:{width:414,height:700},actions:actions.map(a=>a.op),frameRequests,conditionalFrames,scriptErrors:errors.length,codec:b.performance.codec}));
}finally{if(phoneTarget&&engine.pipe&&!engine.pipe.closed)await engine.pipe.send('Target.closeTarget',{targetId:phoneTarget}).catch(()=>{});engine.destroy();await engine.closing;for(const s of sockets)s.destroy();if(server.listening)await new Promise(r=>server.close(r));remove(root);}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
