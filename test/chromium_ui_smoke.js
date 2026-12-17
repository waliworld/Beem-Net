'use strict';
process.env.MGU_EMULATOR_MODE='1';
const fs=require('fs'),path=require('path'),assert=require('assert'),EventEmitter=require('events');
const root=path.resolve(process.env.MGU_UI_SMOKE_ROOT||path.join(__dirname,'../dist/mgu_browser/source/javascript')),data=path.resolve(__dirname,'../.local/ui-smoke-070');
fs.mkdirSync(data,{recursive:true});const storeFile=path.join(data,'browser-state.json');
assert(fs.readFileSync(root+'/kit/mgu.js','utf8').includes("require('../browser_shutdown').run(() => process.exit(0))"),'Packaged kit must await bounded Browser shutdown cleanup');
if(fs.existsSync(storeFile))fs.unlinkSync(storeFile);
const {Recorder,play}=require(root+'/kit/record'),{Canvas}=require(root+'/kit/canvas');
const RealBrowserClient=require(root+'/browser_client');
const ClusterVideo=require(root+'/cluster_video');
let clusterVideo;
require.cache[require.resolve(root+'/cluster_video')].exports=class extends ClusterVideo{
    constructor(...args){super(...args);clusterVideo=this;}
};
let browser,ready,tick,frame,closed=false,controllerInput,recorder,extra=0;const timers=[];
class FakeBrowser extends EventEmitter{
    constructor(){super();browser=this;this.calls=[];this.tabs=[];}
    async start(url,options){this.startSize=options.viewport;this.child=true;await this.newTab(url);this.emit('started');if(url)this.emit('navigation',url);}
    async newTab(url){const t={id:'test-'+(this.tabs.length+1),url:url||'',title:'',active:true};this.tabs.forEach(t=>t.active=false);this.tabs.push(t);this.url=t.url;this.emit('tabs',this.tabs);this.emit('tabSelected',t);}
    async selectTab(id){this.tabs.forEach(t=>t.active=t.id===id);const t=this.tabs.find(t=>t.active);this.url=t.url;this.emit('tabs',this.tabs);this.emit('tabSelected',t);}
    async closeTab(id){this.calls.push('closeTab');this.tabs=this.tabs.filter(t=>t.id!==id);if(!this.tabs.length)await this.newTab('');else await this.selectTab(this.tabs[0].id);}
    async clearTab(){this.calls.push('clearTab');}
    async wifiStatus(){return {supported:true,connected:false};}async wifiConnect(ssid,password){this.wifi={ssid,password};return {supported:true,joining:true};}
    async wifiScan(){return {supported:true,networks:[{ssid:'Test-Hotspot',signal:-53,secure:true}]};}
    async wifiReconnect(){}async mediaAction(action){this.calls.push('video-'+action);}
    async syncPreferences(locale,blockAds,tablet){this.tablet=tablet;await this.setLocale(locale);return this.request('contentBlocking',{enabled:blockAds});}
    async selectVisible(){this.calls.push('web-select');}
    async setLocale(locale){this.locale=locale;}
    async navigate(url){this.url=url;if(this.tabs[0])this.tabs.find(t=>t.active).url=url;this.emit('navigation',url);}
    async request(op,args){
        if(op==='releaseClusterSource')return {};
        if(op==='files')return this.filesState||{downloads:[],chooser:null};
        if(op==='dialogReply'){this.lastDialogReply=args;this.emit('dialog',null);return {handled:true};}
        if(op==='permissionStatus')return {available:true,origin:'https://q.com',permissions:[{name:'camera',state:'prompt'}]};
        if(op==='permissionSet'){this.lastPermissionSet=args;return {available:true,origin:args.expectedOrigin,permissions:[{name:args.name,state:args.setting}]};}
        if(op==='permissionAnswer'){this.lastPermissionAnswer=args;this.emit('permission',{id:args.permissionId,state:'resolved'});return {};}
        if(op==='cancelFileChooser'){this.emit('fileChooser',null);return {};}
        if(op==='authReply'){this.lastAuthReply=args;this.emit('auth',null);return {handled:true};}
        if(op==='findText'){const state={active:true,query:args.query,found:true,caseSensitive:!!(args.options&&args.options.caseSensitive)};this.emit('find',state);return state;}
        if(op==='clearFind'){this.emit('find',{active:false,query:'',found:false});return {};}
        if(op==='privacyStatus')return this.privacy||{supported:true,locked:false,rememberSessions:false,rememberCache:false,protection:'Fixture protection'};
        if(op==='privacyConfigure'){this.privacy=Object.assign(await this.request('privacyStatus'),args.prefs);return this.privacy;}
        if(op==='vaultList')return [];
        if(op==='remoteStatus')return this.remote||{active:false};
        if(op==='remoteStart'){this.remote={active:true,address:'172.20.10.3',url:'http://172.20.10.3:39123/r/AbCdEfGhIjKlMnOpQrStUv',phoneConnected:false};return this.remote;}
        if(op==='remotePreviewStart')return {key:'12345678901234567890'};
        if(op==='remotePreviewStop'){this.calls.push(op);return {};}
        if(op==='remotePreviewFrame'){assert.equal(args.key,'12345678901234567890');return {atlas:Buffer.alloc(86400)};}
        if(op==='remoteStop'){this.remote={active:false};return this.remote;}
        if(op==='remoteDisplayReturn'){this.emit('remote',{event:'display',phoneDisplay:false});return this.remote;}
        if(op==='contentBlocking'){this.calls.push('block-'+args.enabled);return {enabled:args.enabled};}
        if(op==='audioTest'){this.calls.push('audio-test');return {generated:true,audibleVerified:false,durationMs:1000};}
        if(op==='audioStatus')return {route:this.vehicleRoute?'mgu-smartx':this.audioRoute?'local':'none',bridgeReady:!!this.vehicleRoute&&this.helperReady!==false,routeAvailable:false};
        if(op==='audioRoute'){this.calls.push(args.enabled?'audio-route-start':'audio-route-stop');return {route:'mgu-smartx',routeAvailable:args.enabled};}
        if(op==='mediaFocus'||op==='mediaPress'){this.calls.push(op);return {};}
        if(op==='vaultUnlock'){assert.equal(args.password,'w'.repeat(12));this.privacy.locked=false;this.privacy.needsSetup=false;return this.privacy;}
        assert.equal(op,'mediaCapabilities');return {mediaEnabled:true,widevine:true,h264:true,vp9:true,audio:{route:this.dynamic?'mgu-dynamic':this.vehicleRoute?'mgu-smartx':this.audioRoute?'local':'none',routeAvailable:!!this.audioRoute,speakerVerified:false}};
    }
    async text(){}async fillStructured(value){this.structuredValue=value;}async key(){this.calls.push('web-key');}async tap(){}async scroll(delta,options){this.scrollDelta=delta;this.scrollOptions=options;}
    async focusPage(delta){this.calls.push('web-focus');this.focusDelta=delta;}async pressPage(){this.calls.push('web-press');}async leavePage(){this.calls.push('web-leave');}
    async focusMedia(delta){return this.request('mediaFocus',{delta});}async pressMedia(){return this.request('mediaPress');}
    cancelController(){this.calls.push('controller-cancel');return RealBrowserClient.prototype.cancelController.call(this);}
    controller(op,delta,mode){return RealBrowserClient.prototype.controller.call(this,op,delta,mode);}pumpController(){return RealBrowserClient.prototype.pumpController.call(this);}
    async back(){this.calls.push('back');}async forward(){this.calls.push('forward');}async reload(){this.calls.push('reload');}
    async stopLoading(){}async resize(w,h,zoom){this.size=[w,h,zoom];}
    setMinimized(value){this.minimized=value;}
    async stop(reason,exit){this.exitRequested=exit;this.child=null;this.calls.push('stop');this.emit('blocked','Browser geschlossen');}destroy(){}
}
const display={_place(){},_drawChrome(){},_claimTabs(){},_touch(){},_repaint(){},pageTargets:[],focusKey:null};
let hmiFocused=true,focusRequest=null,visibilityChanged;
const ui={onClick(){},onVisible(fn){visibilityChanged=fn;},onFocus(){},isVisible(){return !closed;},hasFocus(){return hmiFocused;},async open(name){assert.equal(name,'MAIN');vehicleCalls.push('focus-main');if(focusRequest)await focusRequest();},image(name,cv){frame=cv;display.pageTargets=cv.targets;},async close(){closed=true;}};
const vehicleCalls=[],vehicleConnections=[],vehicleDisconnected=[],vehicleSource={sourceID:287,name:'CarLifeMedia',availability:{availability:'A_UNAVAILABLE',availabilityReason:0}};
const signals={proxy:async iface=>iface,onAvailable:async(proxy,fn)=>fn(true),call:async(proxy,method,args)=>{
    vehicleCalls.push(method);
    if(method==='getListMainSources')return {listSources:[vehicleSource]};
    if(method==='getListMainConnections')return {listConnections:vehicleConnections.slice()};
    if(method==='hookSourceAvailablityStatusChange'){vehicleSource.availability=args.availability;return {};}
    if(method==='connect'){vehicleConnections.push({sourceID:287,sinkID:1024,mainConnectionID:31,connectionState:'CS_CONNECTED'});return {amError:'E_OK',mainConnectionID:31};}
    if(method==='disconnect'){vehicleDisconnected.push(args.mainConnectionID);const index=vehicleConnections.findIndex(c=>c.mainConnectionID===args.mainConnectionID);if(index>=0)vehicleConnections.splice(index,1);return {amError:'E_OK'};}
    throw Error('Unexpected AudioManager method');
}};
const ctx={ui,signals,display,dataDir:data,log:{info(){},warn(){}},controller:{onInput(fn){controllerInput=fn;}},hideButton(){},onTap(){},onScroll(){},loop(name,hz,fn){assert.equal(hz,12);tick=fn;},canvas(w,h){
    if(!recorder||recorder.w!==w){recorder=new Recorder(w,h);const text=recorder.text.bind(recorder);recorder.text=(label,x,y,size,color,opts)=>{recorder.textCalls.push({label:String(label),x,y});return text(label,x,y,size,color,opts);};}
    recorder.reset();recorder.textCalls=[];recorder.extra=extra;return recorder;
}};
process.env.MGU_PANIC_DIR=fs.mkdtempSync(path.join(data,'stop-all-'));
const {Panic,POLL_MS}=require(root+'/kit/panic'),panic=new Panic('beem-net'),observed=[];
panic.watch(on=>observed.push(on));
ctx.watchStopAll=require(root+'/browser_shutdown').stopAllWatch(panic,POLL_MS);
require.cache[require.resolve(root+'/kit/mgu')]={exports:{run:opts=>{ready=opts.start(ctx);}}};
require.cache[require.resolve(root+'/browser_client')]={exports:FakeBrowser};
const interval=global.setInterval;global.setInterval=(fn,ms)=>{const t=interval(fn,ms);timers.push(t);return t;};
require(root+'/app');global.setInterval=interval;
function snapshot(name){
    const canvas=new Canvas(display.browserWidth||1600,520+frame.extra);
    play(frame.words(),canvas);
    fs.writeFileSync(path.resolve(__dirname,'../.local/'+name+'-preview.png'),canvas.png());
}
function checkTargets(){
    const targets=frame.targets.filter(t=>!t.controllerOnly);
    for(let i=0;i<targets.length;i++){
        const a=targets[i];
        assert(a.x>=0&&a.y>=0&&a.x+a.w<=(display.browserWidth||1600)&&a.y+a.h<=520+frame.extra,'Outside display: '+a.key);
        for(const b of targets.slice(i+1)){
            assert(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,'Overlapping controls: '+a.key+' and '+b.key);
        }
    }
}
const otherApp=new Panic('other-app');
async function flag(on){
    assert(otherApp.set(on));
    for(let i=0;i<40&&panic.on!==on;i++)await new Promise(resolve=>setTimeout(resolve,10));
    assert.strictEqual(panic.on,on);
}
async function checkStopAll(){
    assert(!panic.timer,'Stop all uses filesystem events during an active session');
    await flag(true);await flag(false);
    assert.deepEqual(observed.splice(0),[true,false]);
}
const press=async key=>{const t=frame.targets.find(t=>t.key===key);assert(t,'Missing target '+key);await t.run();tick();checkTargets();};
(async()=>{try{
    await ready;browser.emit('ready',{minimize:true});await new Promise(r=>setImmediate(r));tick();assert(frame.targets.some(t=>t.key==='home'));assert(!frame.targets.some(t=>t.key==='address'));
    const firstTab=browser.tabs[0];
    await press('minimize');
    assert(closed&&browser.minimized&&browser.child,'Minimize keeps the active page');
    await checkStopAll();
    closed=false;visibilityChanged();tick();
    assert(!browser.minimized&&browser.child&&firstTab===browser.tabs[0],'Reopening keeps the same browser tab');
    assert.strictEqual(browser.tablet,true);assert.equal(browser.startSize.width,960);assert.equal(browser.startSize.zoom,100);
    for(const [width,heightExtra] of [[1960,0],[1600,0],[1600,80]]){
        display.browserWidth=width;
        extra=heightExtra;
        tick();checkTargets();snapshot('home-'+width);
        for(const key of ['home','settings','close','urlbar']){
            const control=frame.targets.find(t=>t.key===key);
            assert(control.w>=52&&control.h>=52,'Toolbar target is too small: '+key);
        }
        browser.emit('tabs',Array.from({length:8},(_,i)=>({id:'wide-tab-'+i,title:'Open tab '+(i+1),active:i===0})));
        tick();checkTargets();
        assert.equal(frame.targets.filter(t=>t.key.startsWith('tab-close-')&&t.w===48).length,8);
        browser.emit('tabs',browser.tabs);
        tick();
        browser.dynamic=width===1960;
        await press('home-maps');
        assert(!frame.targets.some(t=>t.key==='route-waze'));
        await press('map-area');await press('key-0-0');await press('done');
        await press('map-destination');await press('key-1-0');await press('done');
        await press('route-google');await press('route-waze');
        snapshot('maps-'+width);
        await press('map-clear');assert(!frame.targets.some(t=>t.key==='map-waze'));
        await press('map-back');assert.equal(display.focusKey,'tgt:home-maps');
        display.gpuStats={fps:52,avgUs:4400,maxUs:9500};
        await press('home-media');
        assert(frame.textCalls.some(t=>/Center UI at open|Menü beim Öffnen/.test(t.label)&&t.label.includes('52 fps')));
        clusterVideo.sentRate=()=>29;tick();
        assert(frame.textCalls.some(t=>/Sent to cluster|Zum Kombi gesendet/.test(t.label)&&t.label.includes('29 fps')));
        assert(!frame.textCalls.some(t=>t.label.includes('52 fps')));
        delete clusterVideo.sentRate;tick();
        assert.equal(frame.targets.some(t=>t.key==='audio-file-test'),browser.dynamic,'The packaged file test is available only on iDrive 8');
        const yes=browser.locale.toLowerCase().startsWith('de')?'Ja':'Yes';
        assert(frame.textCalls.some(t=>t.label==='H.264: '+yes+'   VP9: '+yes),'Codec support follows the active language');
        await press('streaming-back');assert.equal(display.focusKey,'tgt:home-media');
        await press('home-remote');await press('remote-preview');
        assert(frame.textCalls.some(t=>t.label.includes('172.20.10.3')&&!t.label.includes('/r/')));
        assert(!clusterVideo.options.allowed(),'No map hold before a frame arrives');
        const previewConnect=clusterVideo.connect;
        clusterVideo.connect=()=>{};
        browser.emit('remote',{event:'preview',key:'wrong'});assert(!clusterVideo.options.allowed());
        browser.emit('remote',{event:'preview',key:'12345678901234567890'});
        assert(clusterVideo.options.allowed()&&clusterVideo.options.followMaps());
        assert.equal((await clusterVideo.options.capture()).length,86400);
        await press('remote-preview-stop');assert(!clusterVideo.options.allowed());
        clusterVideo.connect=previewConnect;
        assert(browser.calls.includes('remotePreviewStop'));
        await press('remote-back');assert.equal(display.focusKey,'tgt:home-remote');
        await press('settings');snapshot('settings-'+width);
        await press('admin-settings');snapshot('admin-pin-'+width);
        for(const digit of '1234')await press('admin-digit-'+digit);
        await press('admin-unlock');assert(!frame.targets.some(t=>t.key==='admin-lock'));
        for(const digit of '2463')await press('admin-digit-'+digit);
        assert(!frame.textCalls.some(t=>t.label.includes('2463')),'PIN stays masked');
        await press('admin-unlock');snapshot('admin-'+width);
        await press('admin-lock');await press('admin-back');
        await press('home-edit');await press('mode-symbols');await press('cancel');await press('settings-done');
    }
    const frequent=frame.targets.find(t=>t.key==='list-frequent'),label=frame.textCalls.find(t=>['Frequently visited','Häufig besucht'].includes(t.label));
    assert(label&&label.y>frequent.y&&label.y<frequent.y+frequent.h,'Translated text and its hit target must share the tab-row offset');
    await press('urlbar');assert(frame.targets.some(t=>t.key==='mode-123'));await press('key-0-0');await press('suffix');await press('done');
    assert.equal(browser.url,'https://q.com/','Address should open with automatic HTTPS');
    await new Promise(resolve=>setImmediate(resolve));assert(browser.size&&browser.size[0]===960,'The frontend bootstraps its viewport before the first image arrives');
    browser.emit('frame',{width:1280,height:380,rgba:Buffer.alloc(1280*380*4)});tick();
    browser.emit('navigationState',{url:'https://q.com/',title:'Q',canBack:true,canForward:true});tick();
    assert(!frame.targets.some(t=>t.key==='quick-cluster'));
    const beforeWatch=browser.mediaAction,connect=clusterVideo.connect;
    let connections=0;
    clusterVideo.connect=()=>{connections++;};
    browser.mediaAction=async action=>{
        browser.calls.push('video-'+action);
        browser.emit('media',{fullscreen:true,playerMode:true,hasSiteControls:true,paused:action!=='play',playing:action==='play'});
    };
    const watch='https://m.youtube.com/watch?v=one&list=group';
    browser.emit('location',watch);browser.emit('media',{paused:true,hasMedia:true});tick();
    checkTargets();
    await press('cluster-size-75');
    assert.equal(clusterVideo.size,75);
    assert.equal(JSON.parse(fs.readFileSync(storeFile)).clusterSize,75);
    assert.equal(connections,0);
    await press('quick-cluster');
    await press('cluster-size-50');
    assert.equal(clusterVideo.size,50);
    await press('cluster-size-100');
    assert.equal(clusterVideo.size,100);
    assert(!frame.targets.some(t=>t.key==='cluster-zoom'));
    assert.deepEqual(browser.calls.filter(call=>call.startsWith('video-')).slice(-2),['video-fullscreen','video-play']);
    assert(clusterVideo.options.followMaps()&&connections>0,'One press starts the fullscreen Maps layout');
    const originalPage=browser.url;
    browser.tabs[0].url=watch;
    browser.clusterVideoFrame=async source=>{browser.lastSource=source;return Buffer.alloc(86400);};
    browser.setClusterOnly=tab=>{browser.clusterOnly=tab;};
    await clusterVideo.options.capture();clusterVideo.layer=true;
    browser.emit('media',{fullscreen:false,hasMedia:true,paused:false,playing:true});tick();
    assert(clusterVideo.options.allowed(),'Inline playback retains the source');
    await press('home');
    assert.equal(browser.tabs.length,2,'Home preserves the video in its own tab');
    assert.equal(browser.tabs[0].url,watch);
    await clusterVideo.options.capture();
    assert.equal(browser.lastSource,'test-1','Another tab cannot redirect cluster capture');
    await press('minimize');
    assert(closed&&browser.child&&browser.clusterOnly==='test-1','Minimize keeps established cluster playback');
    await checkStopAll();
    assert(clusterVideo.options.allowed());
    closed=false;visibilityChanged();tick();
    assert(!browser.clusterOnly&&browser.child,'Reopening uses the same running browser');
    await press('tab-close-test-2');
    browser.emit('frame',{width:1280,height:380,rgba:Buffer.alloc(1280*380*4)});tick();
    browser.url=originalPage;browser.tabs[0].url=originalPage;
    await press('quick-cluster');assert(!clusterVideo.options.allowed(),'One press returns the cluster to navigation');
    browser.mediaAction=beforeWatch;clusterVideo.connect=connect;
    browser.emit('media',{fullscreen:true,playing:true,currentTime:126.9,duration:720});
    browser.emit('media',{fullscreen:true,playing:true,adPlaying:true,currentTime:5,duration:15});
    browser.emit('media',{fullscreen:true,issue:'player',paused:true,currentTime:0});tick();checkTargets();
    assert.equal(browser.url,'https://q.com/','No automatic reload on site errors');
    await press('retry-playback');
    assert.equal(browser.url,watch+'&t=126s','Retry requests the last content position and preserves playlist context');
    browser.emit('location','https://www.youtube.com/watch?v=two');
    browser.emit('media',{issue:'network',paused:true});tick();
    let reloads=0;browser.reload=async()=>{reloads++;};
    await press('retry-playback');assert.equal(reloads,1,'Never carry progress into another watch video');
    await browser.navigate('https://q.com/');
    browser.emit('navigationState',{url:'https://q.com/',title:'Q',canBack:true,canForward:true});
    browser.emit('media',{fullscreen:false,playing:false});tick();
    await press('back');await press('forward');assert(browser.calls.includes('back')&&browser.calls.includes('forward'));
    await press('tab-new');assert.equal(browser.tabs.length,2);await press('tab-test-1');assert.equal(browser.url,'https://q.com/');await press('tab-close-test-2');assert.equal(browser.tabs.length,1);
    await press('bookmark');assert(JSON.parse(fs.readFileSync(storeFile)).bookmarks.some(i=>i.url==='https://q.com/'));
    await press('settings');await press('home-current');assert.equal(JSON.parse(fs.readFileSync(storeFile)).homepage,'https://q.com/');
    await press('site-desktop');assert.strictEqual(browser.tablet,false);
    assert.strictEqual(JSON.parse(fs.readFileSync(storeFile)).tablet,false);
    await press('settings-done');assert.equal(browser.size[2],75,'Desktop restores the old 1280 CSS pixel layout');
    await press('settings');await press('site-tablet');await press('settings-done');
    assert.strictEqual(browser.tablet,true);assert.equal(browser.size[2],100,'Fast tablet uses 960 CSS pixels');
    assert(!browser.calls.includes('reload'),'Switching modes must never resubmit or reload a page automatically');
    await press('settings');
    await press('home-edit');await press('mode-123');await press('mode-symbols');
    const {Display}=require(root+'/kit/display');
    const ring=Display.prototype._ring.call({_tabList:()=>({tabs:[],settings:-1}),pageTargets:frame.targets,pageScroll:frame.scroll,onScroll:()=>{},buttons:()=>[]});
    assert(!ring.some(p=>p.scroll));assert(ring.some(p=>p.k==='tgt:key-0-0'));
    snapshot('url-keyboard');
    await press('cancel');await press('home-empty');await press('network-settings');
    await press('wifi-ssid');await press('key-0-0');await press('done');
    await press('wifi-scan');await press('wifi-network-0');for(let i=0;i<8;i++)await press('key-0-1');await press('done');
    const passwordText='w'.repeat(8);assert(!JSON.stringify(frame).includes(passwordText),'Password must never enter renderer text');
    await press('wifi-connect');assert.deepEqual(browser.wifi,{ssid:'Test-Hotspot',password:passwordText});
    await press('wifi-back');await press('settings-done');
    await press('settings');await press('privacy-settings');await press('remember-sessions');assert(browser.privacy.rememberSessions);
    await press('remember-cache');assert(browser.privacy.rememberCache);await press('clear-history');assert(frame.targets.some(t=>t.key==='privacy-confirm'));await press('privacy-cancel');
    await press('passwords');assert(frame.targets.some(t=>t.key==='vault-save'));await press('vault-back');
    browser.privacy.locked=true;browser.privacy.needsSetup=true;tick();await press('vault-unlock');for(let i=0;i<12;i++)await press('key-0-1');assert(!JSON.stringify(frame).includes('w'.repeat(12)),'Master password must stay out of rendered text');await press('done');for(let i=0;i<12;i++)await press('key-0-1');await press('done');assert.equal(browser.privacy.locked,false);
    await press('privacy-back');await press('settings-done');
    // Phone remote control: QR panel, connection notice, new code and stop.
    await press('settings');await press('remote-settings');await new Promise(r=>setImmediate(r));tick();
    const cameraInstruction=browser.locale.toLowerCase().startsWith('de')?'Mit der Handy-Kamera scannen':'Scan with your phone camera';
    assert(frame.textCalls.some(t=>t.label===cameraInstruction),'QR instructions match the active language');
    const qrImage=require(root+'/kit/record').imageById.get(701);
    assert(qrImage&&qrImage.w>0&&qrImage.w===qrImage.h&&qrImage.data.length===qrImage.w*qrImage.h*4,'QR image registered with complete pixels');
    assert(frame.images.has(701),'QR image is drawn in the remote panel');
    assert(frame.targets.some(t=>t.key==='remote-new')&&frame.targets.some(t=>t.key==='remote-stop'),'QR renewal and remote stop remain available');
    snapshot('remote');
    browser.emit('remote',{event:'connected'});tick();assert(!frame.targets.some(t=>t.key==='remote-stop'),'panel closes when the phone connects');
    const remotePage={width:32,height:16,rgba:Buffer.alloc(32*16*4,128)};
    browser.emit('frame',remotePage);tick();assert(frame.images.has(700));
    browser.emit('remote',{event:'display',phoneDisplay:true});tick();
    assert.deepEqual(frame.targets.map(t=>t.key),['remote-display-return'],'iDrive keeps an escape control while the phone owns the display');
    browser.emit('frame',remotePage);tick();assert(!frame.images.has(700),'An in-flight picture cannot show during takeover');
    await press('remote-display-return');browser.emit('frame',remotePage);tick();assert(frame.images.has(700),'Returning to iDrive restores the browser picture');
    await press('settings');await press('remote-settings');await new Promise(r=>setImmediate(r));tick();await press('remote-stop');assert.equal(browser.remote.active,false);
    await press('block-ads');assert.equal(browser.calls[browser.calls.length-1],'block-true');await press('block-ads');assert.equal(browser.calls[browser.calls.length-1],'block-false');await press('settings-done');
    await press('settings');await press('streaming-settings');
    checkTargets();
    assert(frame.textCalls.some(t=>/No audio output detected|Kein Audio-Ausgang erkannt/.test(t.label)),'Missing audio output must be explained');
    clusterVideo.fail('renderer-refused','pixel memory is full');tick();
    assert(frame.textCalls.some(t=>/renderer refused the video|Renderer hat das Video abgelehnt/.test(t.label)),'Streaming settings retain the renderer failure after the fallback');
    await press('cluster-video-toggle');
    assert(frame.textCalls.some(t=>t.label==='pixel memory is full'),'Cluster source settings show the actual renderer detail');
    await press('source-maps');
    assert(!clusterVideo.lastStop,'Choosing a source clears the last failure');
    await press('audio-test');assert(!browser.calls.includes('audio-test'),'No tone can start when the audio route is missing');
    browser.audioRoute=true;await press('audio-test');assert(browser.calls.includes('audio-test'));
    assert(frame.textCalls.some(t=>/Check audible output|Hörbare Ausgabe/.test(t.label)),'Generating a test tone must ask the user to check audibility');
    await press('media-fullscreen');assert(browser.calls.includes('video-fullscreen'));
    assert(!frame.targets.some(t=>t.key==='streaming-back'),'Successful fullscreen dismisses settings even without another media event');
    await press('settings');await press('streaming-settings');
    await press('media-toggle');assert(browser.calls.includes('video-toggle'));
    browser.audioRoute=true;await press('settings');await press('streaming-settings');
    assert(frame.textCalls.some(t=>/vehicle sound unverified|Fahrzeugton unbestätigt/.test(t.label)),'An available output must not be presented as verified vehicle sound');
    browser.vehicleRoute=true;await press('audio-test');await new Promise(r=>setImmediate(r));
    assert(vehicleCalls.includes('connect')&&vehicleCalls.includes('disconnect'),'Vehicle test tone acquires and releases the owned AudioManager route');
    assert(browser.calls.indexOf('audio-route-start')<browser.calls.lastIndexOf('audio-test'),'Vehicle output is ready before generating its tone');
    assert(browser.calls.includes('audio-route-stop'));assert.equal(vehicleConnections.length,0);
    // A busy CarLife source is taken over after a genuine HMI-open request.
    // Other sources remain connected, and closing releases only our new ID.
    vehicleSource.availability={availability:'A_AVAILABLE',availabilityReason:0};
    vehicleConnections.push({sourceID:287,sinkID:1024,mainConnectionID:81,connectionState:'CS_CONNECTED'},
        {sourceID:287,sinkID:1030,mainConnectionID:82,connectionState:'CS_CONNECTED'},
        {sourceID:200,sinkID:1024,mainConnectionID:83,connectionState:'CS_CONNECTED'});
    const takeoverAt=vehicleCalls.length;let finishFocus;
    focusRequest=()=>new Promise(resolve=>finishFocus=resolve);
    const takeover=frame.targets.find(t=>t.key==='audio-test').run();await new Promise(r=>setImmediate(r));
    assert(vehicleCalls.slice(takeoverAt).includes('focus-main'),'Busy-source takeover requests actual MAIN foreground');
    assert(!vehicleCalls.slice(takeoverAt).some(m=>['disconnect','connect','hookSourceAvailablityStatusChange'].includes(m)),'AudioManager mutations wait for the focus request');
    finishFocus();await takeover;await new Promise(r=>setImmediate(r));tick();focusRequest=null;
    assert.deepEqual(vehicleConnections.map(c=>c.mainConnectionID),[83],'Takeover and release preserve unrelated audio sources');
    assert(vehicleDisconnected.includes(81)&&vehicleDisconnected.includes(82),'All occupied routes of the requested source are replaced');
    assert(!vehicleDisconnected.includes(83),'A different source is never disconnected');
    assert(vehicleCalls.slice(takeoverAt).indexOf('focus-main')<vehicleCalls.slice(takeoverAt).indexOf('disconnect'),'HMI focus precedes the audio takeover');
    // A fresh playback request must survive cancellation of an older handoff,
    // even when there is no later media event to retry steady WebAudio.
    vehicleConnections.push({sourceID:287,sinkID:1024,mainConnectionID:84,connectionState:'CS_CONNECTED'});
    let resumedFocus,focusAttempts=0;
    focusRequest=()=>++focusAttempts===1?new Promise(resolve=>resumedFocus=resolve):Promise.resolve();
    const resumedAt=vehicleCalls.length;
    browser.emit('media',{fullscreen:false,audible:true,playing:true});await new Promise(r=>setImmediate(r));
    assert.equal(typeof resumedFocus,'function');
    browser.emit('media',{fullscreen:false,audible:false,playing:false});
    browser.emit('media',{fullscreen:false,audible:true,playing:true});
    resumedFocus();
    for(let i=0;i<20&&!vehicleConnections.some(c=>c.mainConnectionID===31);i++)await new Promise(r=>setImmediate(r));
    assert.equal(focusAttempts,2,'Resuming playback starts a new handoff instead of reusing the cancelled promise');
    assert.equal(vehicleCalls.slice(resumedAt).filter(m=>m==='connect').length,1,'Only the fresh playback intent connects');
    assert.deepEqual(vehicleConnections.map(c=>c.mainConnectionID).sort((a,b)=>a-b),[31,83]);
    const beforeUnknown=vehicleCalls.filter(m=>m==='disconnect').length;
    browser.emit('media',{fullscreen:false,audible:false,playing:false,activityUnknown:true});await new Promise(r=>setImmediate(r));
    assert(vehicleConnections.some(c=>c.mainConnectionID===31),'An unknown query briefly holds only the already-owned route');
    assert.equal(vehicleCalls.filter(m=>m==='disconnect').length,beforeUnknown);
    await new Promise(resolve=>setTimeout(resolve,4100));await new Promise(r=>setImmediate(r));
    assert.deepEqual(vehicleConnections.map(c=>c.mainConnectionID),[83],'An unchanged unknown state releases the route after the finite grace without requiring another media event');
    browser.emit('media',{fullscreen:false,audible:false,playing:false});await new Promise(r=>setImmediate(r));focusRequest=null;
    assert.deepEqual(vehicleConnections.map(c=>c.mainConnectionID),[83]);
    browser.emit('media',{fullscreen:false,audible:false,playing:false,activityUnknown:true});await new Promise(r=>setImmediate(r));
    assert.deepEqual(vehicleConnections.map(c=>c.mainConnectionID),[83],'Unknown activity alone never starts a new audio takeover');
    // The SDK wrapper may resolve even when HMI focus was not granted.
    vehicleConnections.splice(0);vehicleConnections.push({sourceID:287,sinkID:1024,mainConnectionID:91,connectionState:'CS_CONNECTED'});
    const refusedAt=vehicleCalls.length,tonesBefore=browser.calls.filter(c=>c==='audio-test').length;
    focusRequest=async()=>{hmiFocused=false;};await press('audio-test');hmiFocused=true;focusRequest=null;
    assert(!vehicleCalls.slice(refusedAt).some(m=>['disconnect','connect','hookSourceAvailablityStatusChange'].includes(m)),'Unconfirmed HMI focus must not take over audio');
    assert.equal(browser.calls.filter(c=>c==='audio-test').length,tonesBefore,'Focus refusal cannot start output or a test tone');
    vehicleConnections.splice(0);vehicleSource.availability={availability:'A_UNAVAILABLE',availabilityReason:0};
    const streaming=new Canvas(1600,533);play(frame.words(),streaming);fs.writeFileSync(path.resolve(__dirname,'../.local/streaming-preview.png'),streaming.png());
    await press('stream-1');assert.equal(browser.url,'https://www.netflix.com/login','Netflix opens the existing-account login form directly');
    await press('tab-close-test-2');await press('settings');await press('streaming-settings');
    await press('stream-2');assert.equal(browser.url,'https://www.disneyplus.com/');
    await press('tab-close-test-2');
    browser.emit('frame',{width:1280,height:380,rgba:Buffer.alloc(1280*380*4)});tick();
    let knob=100;const feed=async(delta,pb)=>{knob+=delta;const v={frontRotaryEncoderOperation:knob,frontRotaryEncoderPushButton:pb||0,frontRotaryEncoderDeflection:0};controllerInput(v);controllerInput(v);await new Promise(r=>setImmediate(r));tick();};
    await feed(0,0);await feed(1,0);assert.equal(browser.scrollDelta,72,'Knob scrolls the page without a touch');
    controllerInput({frontRotaryEncoderOperation:knob,frontRotaryEncoderPushButton:0,frontRotaryEncoderDeflection:10});
    await feed(0,0);display.focusKey='tgt:tab-test-1';await feed(0,1);await feed(0,0);await feed(1,0);
    assert.equal(display.focusKey,'tgt:tab-close-test-1','Selecting current tab must keep browser controls active');
    display.focusKey='tgt:library';await feed(0,1);await feed(0,0);await feed(1,0);assert.equal(display.focusKey,'tgt:list-frequent');await feed(1,0);assert.equal(display.focusKey,'tgt:list-bookmarks');
    await feed(0,1);await feed(0,0);await feed(1,0);assert.equal(display.focusKey,'tgt:list-history');await feed(0,1);await feed(0,0);
    assert(!browser.calls.some(c=>/^web-(key|focus|press)$/.test(c)),'Browser controls must never send their rotary/press input into the web page');
    await press('library');
    display._touch(1,500,300);display._touch(2,500,250);display._touch(3,500,250);
    await new Promise(r=>setImmediate(r));
    assert(Number.isFinite(browser.scrollDelta)&&browser.scrollDelta>0,'Released drag must retain its queued scroll delta');
    await feed(1,0);await feed(0,1);await feed(0,0);
    assert(browser.calls.includes('web-select'),'First press enters selection mode');
    browser.emit('media',{fullscreen:false,playerMode:true,playing:true,hasSiteControls:true});
    browser.emit('location','https://q.com/?preview=1');tick();
    browser.emit('input',{editable:true,controllerFocus:true});tick();
    assert(!frame.targets.some(t=>t.key==='keyboard-close'),'Selecting a field does not interrupt rotary movement');
    await feed(1,0);await feed(0,1);await feed(0,0);
    assert(browser.calls.includes('web-focus')&&browser.calls.includes('web-press'),'An inline preview and same-page URL update preserve webpage rotary selection and activation');
    // A native keyboard must cancel held page-controller work, while keeping
    // the webpage's text-field focus available for subsequent typing.
    const originalRequest=browser.request,controllerCalls=[];let finishController;
    Object.assign(browser,{channel:{},generation:1,lastAllowed:true,gate:{check:()=>({allowed:true})}});
    browser.request=function(op,args){if(op==='pageFocus'){controllerCalls.push(op);return new Promise(resolve=>finishController=resolve);}if(op==='pagePress'){controllerCalls.push(op);return Promise.resolve({});}return originalRequest.call(this,op,args);};
    const heldTurn=RealBrowserClient.prototype.focusPage.call(browser,1);await new Promise(r=>setImmediate(r));
    const queuedTurn=RealBrowserClient.prototype.focusPage.call(browser,2),queuedPress=RealBrowserClient.prototype.pressPage.call(browser);
    browser.emit('input',{editable:true,password:false});tick();checkTargets();assert(frame.targets.some(t=>t.key==='keyboard-close'),'Editable input opens the native keyboard');
    assert((await Promise.all([heldTurn,queuedTurn,queuedPress])).every(r=>r.cancelled),'Opening the keyboard cancels old page turns and activation');
    finishController({});await new Promise(r=>setImmediate(r));assert.deepEqual(controllerCalls,['pageFocus'],'No hidden webpage focus or activation follows the keyboard transition');browser.request=originalRequest;
    await press('keyboard-close');browser.emit('input',{editable:false});
    browser.emit('input',{editable:false,adjusting:true});tick();
    assert(frame.textCalls.some(t=>/Turn: change value|Drehen: Wert ändern/.test(t.label)),'Rotary form editing explains how to finish');
    browser.emit('input',{editable:true,password:false,type:'textarea',multiline:true});tick();await press('text-keyboard');
    const beforeDone=browser.calls.filter(c=>c==='web-key').length;await press('done');assert.equal(browser.calls.filter(c=>c==='web-key').length,beforeDone,'Dismissing a text keyboard must not submit or insert a newline');
    browser.emit('input',{editable:true,password:false,type:'date'});tick();await press('text-keyboard');
    for(const key of ['key-0-1','key-0-9','key-0-1','key-0-5','key-1-7','key-0-0','key-0-0','key-1-7','key-0-9','key-0-7'])await press(key);
    await press('done');assert.equal(browser.structuredValue,'2026-11-08','Native date keyboard uses the structured input broker');browser.emit('input',{editable:false});
    browser.emit('dialog',{id:'native-prompt',type:'prompt',origin:'https://q.com',message:'A real site prompt',defaultPrompt:'initial'});tick();assert(frame.targets.some(t=>t.key==='browser-dialog-accept'));assert(!frame.targets.some(t=>t.key==='page-controller'),'A modal cannot send controller input to a blocked page');
    await press('browser-prompt-edit');await press('key-0-0');await press('done');await press('browser-dialog-accept');assert.deepEqual(browser.lastDialogReply,{dialogId:'native-prompt',accept:true,promptText:'q'});
    browser.emit('permission',{id:'native-permission',state:'requested',origin:'https://frame.example',embeddingOrigin:'https://q.com',permissions:['camera']});tick();await press('browser-permission-deny');assert.equal(browser.lastPermissionAnswer.permissionId,'native-permission');
    await press('settings');await press('permissions-settings');await press('browser-permission-0-0');assert.equal(browser.lastPermissionSet.expectedOrigin,'https://q.com');await press('browser-permissions-done');await press('downloads-settings');assert(frame.targets.some(t=>t.key==='browser-files-phone'));await press('browser-files-done');await press('settings-done');
    browser.emit('fileChooser',{id:'native-chooser',origin:'https://q.com',accept:'.txt',multiple:false,files:[]});tick();assert(frame.targets.some(t=>t.key==='browser-chooser-phone'));await press('browser-chooser-cancel');
    browser.emit('auth',{id:'native-auth',origin:'http://auth.example',realm:'Synthetic test only',scheme:'basic',isProxy:false});tick();await press('browser-auth-username');await press('key-0-0');await press('done');await press('browser-auth-password');for(let i=0;i<12;i++)await press('key-0-0');assert(!JSON.stringify(frame).includes('q'.repeat(12)),'Authentication password never enters native rendering text');await press('done');await press('browser-auth-submit');assert.deepEqual(browser.lastAuthReply,{authId:'native-auth',username:'q',password:'q'.repeat(12),cancel:false});
    await press('settings');await press('find-settings');await press('key-0-0');await press('done');assert(frame.targets.some(t=>t.key==='find-next'));assert(frame.targets.some(t=>t.key==='page-controller'),'Search results remain visible in the page');await press('find-next');await press('find-close');assert(!frame.targets.some(t=>t.key==='find-next'));
    browser.emit('privacy',{supported:true,storage:{state:'failed'}});tick();assert(frame.textCalls.some(t=>/Website-Daten sind nicht|Website data/.test(t.label)),'Unsaved site storage stays visible');browser.emit('privacy',{supported:true,storage:{state:'saved'}});
    const beforeFullscreenCancel=browser.calls.filter(c=>c==='controller-cancel').length;
    browser.emit('find',{active:true,query:'sample',found:true});
    browser.emit('frame',{width:1280,height:380,rgba:Buffer.alloc(1280*380*4)});browser.emit('media',{fullscreen:true,playerMode:true,paused:true,currentTime:10,duration:120});tick();
    assert(!frame.targets.some(t=>t.key==='find-next'||t.key==='urlbar'),'Fullscreen hides both find and browser bars');
    assert.equal(frame.targets.find(t=>t.key==='video-exit').h,52,'The fullscreen exit control has a larger target');
    assert(browser.calls.filter(c=>c==='controller-cancel').length>beforeFullscreenCancel,'Fullscreen transition cancels pending controller work before switching UI');
    await press('video-toggle');await press('video-forward');await press('video-exit');assert(browser.calls.includes('video-toggle')&&browser.calls.includes('video-forward')&&browser.calls.includes('video-exit'));
    browser.emit('media',{fullscreen:true,playerMode:true,hasSiteControls:true,paused:true});tick();
    assert(!frame.targets.some(t=>t.key==='video-toggle'),'Website controls must suppress the native fallback overlay');
    await feed(1,0);await feed(0,1);await feed(0,0);
    assert(browser.calls.includes('mediaFocus')&&browser.calls.includes('mediaPress'),'Fullscreen website controls receive selection and activation');
    browser.emit('media',{fullscreen:false});tick();
    assert(frame.targets.some(t=>t.key==='find-next'),'Fullscreen exit restores the active search');
    await press('find-close');
    browser.emit('media',{fullscreen:true,playerMode:false,hasMedia:true});tick();assert(!frame.targets.some(t=>t.key==='video-toggle'),'Generic page fullscreen cannot display video-only controls');const webFocusBefore=browser.calls.filter(c=>c==='web-focus').length;await feed(1,0);assert(browser.calls.filter(c=>c==='web-focus').length>webFocusBefore,'A fullscreen game or form retains normal page controls');browser.emit('media',{fullscreen:false});tick();
    browser.emit('tabSelected',{id:'popup-fixture',url:'',title:'',loading:false,popup:true});
    browser.emit('frame',{width:1280,height:380,rgba:Buffer.alloc(1280*380*4)});tick();
    assert(frame.targets.some(t=>t.key==='page-controller'),'A blank site popup displays web content instead of the browser start page');
    browser.emit('media',{fullscreen:false,audible:true,playing:true});await new Promise(r=>setImmediate(r));
    assert.equal(vehicleConnections.length,1,'Audible media automatically acquires the available vehicle route');
    browser.emit('navigation','https://example.org/watch');browser.child=null;
    browser.emit('blocked','Browser-Dienst getrennt');await new Promise(r=>setImmediate(r));tick();
    assert.equal(vehicleConnections.length,0,'A disconnected backend releases the frontend-owned audio route');
    browser.emit('ready');await new Promise(r=>setImmediate(r));tick();
    assert(browser.child&&browser.url==='https://example.org/watch','A recovered backend reopens the current page rather than leaving a frozen surface');
    browser.emit('frame',{width:1280,height:380,rgba:Buffer.alloc(1280*380*4)});
    browser.emit('media',{fullscreen:false,audible:true,playing:true});await new Promise(r=>setImmediate(r));
    assert.equal(vehicleConnections.length,1,'Recovered audible playback obtains a new owned route');
    const disconnects=vehicleCalls.filter(m=>m==='disconnect').length;
    browser.helperReady=false;browser.emit('media',{fullscreen:false,audible:true,playing:true});await new Promise(r=>setImmediate(r));
    assert.equal(vehicleConnections.length,0,'A failed output helper must release its AudioManager route');
    assert.equal(vehicleCalls.filter(m=>m==='disconnect').length,disconnects+1);
    assert.equal(vehicleSource.availability.availability,'A_UNAVAILABLE','Helper failure restores source availability instead of holding radio audio');
    browser.emit('media',{fullscreen:false,audible:false,playing:false});await new Promise(r=>setImmediate(r));
    // Closing during an outstanding real focus request cancels takeover,
    // including a late HMI acknowledgement. The old source is left intact.
    browser.helperReady=true;await press('settings');await press('streaming-settings');
    vehicleSource.availability={availability:'A_AVAILABLE',availabilityReason:0};
    vehicleConnections.push({sourceID:287,sinkID:1024,mainConnectionID:92,connectionState:'CS_CONNECTED'});
    let finishClosingFocus;focusRequest=()=>new Promise(resolve=>finishClosingFocus=resolve);
    const cancelledAt=vehicleCalls.length,cancelledTakeover=frame.targets.find(t=>t.key==='audio-test').run();
    await new Promise(r=>setImmediate(r));assert.equal(typeof finishClosingFocus,'function');
    const closingApp=frame.targets.find(t=>t.key==='close').run();await new Promise(r=>setImmediate(r));
    finishClosingFocus();await Promise.all([cancelledTakeover,closingApp]);tick();focusRequest=null;
    assert(!vehicleCalls.slice(cancelledAt).some(m=>['disconnect','connect','hookSourceAvailablityStatusChange'].includes(m)),'Closing cancels takeover before any AudioManager mutation, even after late focus confirmation');
    assert.deepEqual(vehicleConnections.map(c=>c.mainConnectionID),[92]);
    assert(closed&&browser.exitRequested,'Exit closes MAIN and requests immediate service shutdown');assert.equal(browser.child,null,'Close must stop Chromium');
    assert(!panic.timer,'Exit ends the shared Stop all file poll');
    assert(otherApp.set(true));
    await new Promise(resolve=>setTimeout(resolve,50));
    assert(!panic.on,'An exited app must not process Stop all changes');
    closed=false;visibilityChanged();browser.emit('ready',{minimize:true});
    assert(!panic.timer&&panic.on,'Reopen immediately checks for changes during exit');
    assert.deepEqual(observed,[true]);
    await flag(false);
    assert.deepEqual(observed,[true,false],'A reopen must not duplicate listeners');
    browser.child=true;browser.tabs=[{active:true,id:'test-1',url:watch,title:'Video'}];
    browser.emit('tabs',browser.tabs);browser.emit('navigation',watch);
    browser.emit('frame',{width:32,height:16,rgba:Buffer.alloc(32*16*4)});
    browser.emit('media',{fullscreen:true,playerMode:true,playing:true,paused:false});
    clusterVideo.connect=()=>{};tick();await press('quick-cluster');
    await clusterVideo.options.capture();clusterVideo.layer=true;
    browser.emit('media',{fullscreen:false,playing:true,paused:false});tick();
    assert(clusterVideo.options.allowed());
    await press('close');
    assert(closed&&!browser.child&&!browser.clusterOnly&&!clusterVideo.options.allowed()&&!clusterVideo.layer,
        'Explicit exit with an active cluster feed must give the window back to Maps');
    assert(!panic.timer,'Exit from cluster playback also ends Stop all polling');
    const stops=browser.calls.filter(c=>c==='stop').length;let exited=false;
    await require(root+'/browser_shutdown').run(()=>{exited=true;assert(browser.calls.filter(c=>c==='stop').length>stops,'MainApp shutdown must stop Browser before exiting');});
    assert(exited,'Bounded cleanup must complete the requested MainApp exit');
    console.log('SDK UI: tabs, URL keyboard, masked hotspot settings, audio takeover with observed HMI focus, fullscreen controls, target bounds and app close passed');
}finally{timers.forEach(clearInterval);ctx.watchStopAll(false);fs.rmSync(process.env.MGU_PANIC_DIR,{recursive:true,force:true});}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
