'use strict';
const fs=require('fs'),net=require('net'),path=require('path');
const Channel=require('./ipc_protocol'),Browser=require('./browser_session'),peer=require('./peer_uid.node');
const networkProbe=require('./network_probe');
const wifi=require('./wifi_control');
const {SecureBrowserData}=require('./secure_browser_data');
const profileStore=new SecureBrowserData('/var/opt/mgu-browser/data/protected');
const SOCKET='/var/opt/mgu-browser/data/backend.sock';
const activated=process.env.MGU_BROWSER_LISTEN_FD==='4';
const LISTENER='/run/mgu-browser-backend.sock';
const APP_UID=Number(process.env.MGU_BROWSER_APP_UID),SERVICE_UID=Number(process.env.MGU_BROWSER_UID);
const ENGINE=process.env.MGU_BROWSER_ENGINE_ROOT;
if(!Number.isInteger(APP_UID)||APP_UID<12203||SERVICE_UID!==process.getuid()||!ENGINE)throw new Error('Verified runtime identity required');
let owner=null,allowed=false,updated=0,generation=0;
let phase='idle';
let lastNetwork=null;
let lastNetworkStamp='';
let lastNetworkProbe=0;
function status(){fs.writeFileSync('/var/opt/mgu-browser/data/service-state.json',JSON.stringify({uid:process.getuid(),connected:!!owner,allowed,generation,phase,pid:process.pid}));}
const now=()=>{const t=process.hrtime();return t[0]*1000+t[1]/1e6;};
const gate={onBlock:null,check(){return {allowed:allowed&&now()-updated>=0&&now()-updated<1500};}};
let clusterOnly=null,minimized=false;
const hidden=()=>minimized||!!clusterOnly;
const frameSender=require('./frame_delta').sender({owner:()=>owner,allowed:()=>!hidden()&&gate.check().allowed,generation:()=>generation,reuseBuffers:true});
const WebVideo=require('./web_video');
let videoEligible=false;
const webVideo=new WebVideo(APP_UID,value=>{
    if(!value.ready)frameSender.reset();
    if(owner)owner.json({event:'videoLayer',value});
});
function endVideo(){
    if(!webVideo.active)return;
    webVideo.close();
    if(allowed&&!hidden())browser.restorePageImage();
}
const audioGid=Number(process.env.MGU_BROWSER_AUDIO_GID);
// Same firmware marker as BeeMTube2. Choose once, independently of a
// renderer reconnect or a late change in screen size.
const dynamic=fs.existsSync('/usr/lib/oap-mainapp21');
const vehicleAudio=dynamic||Number.isInteger(audioGid)&&audioGid>0&&audioGid<=65535?
    {binary:'/var/opt/mgu-browser/current/audio-bridge',dynamic,gid:audioGid}:null;
// A drained IPC socket does not mean the second hop to the display
// is ready. Keep the compressed frame until both hops can use it.
// A paired phone also consumes the screencast while menus cover the page.
const browser=new Browser({gate,
    videoOutput:jpeg=>!!(webVideo.active&&owner&&!owner.holdFrames&&!hidden()&&gate.check().allowed&&webVideo.write(jpeg)),frameReady:()=>frameSender.canSend()&&(!owner.holdFrames||!!remote.token),mediaDisabled:false,
    // A paired phone consumes compressed images. A covered or busy
    // center display does not need a second decode and pixel upload.
    previewOnly:()=>!!(owner&&owner.holdFrames&&remote.token&&!hidden()),
    frameHeld:()=>!!(owner&&(owner.holdFrames||hidden())),
    keepFrameCurrent:()=>!!(owner&&owner.holdFrames&&!hidden()),
    cdmConfig:'/var/opt/mgu-browser/cdm.json',cdmBundledDirectory:path.join(__dirname,'..','WidevineCdm'),
    cdmStoreRoot:'/var/opt/beem-net-cdm',cdmPackageRoot:'/var/opt/beem-net-widevine',
    binary:'/var/opt/mgu-browser/current/browser-launch',profileRoot:'/var/opt/mgu-browser/work/profiles',fileRoot:'/var/opt/mgu-browser/data/files',profileStore,viewport:{width:1280,height:384},vehicleAudio,env:{FONTCONFIG_FILE:ENGINE+'/fonts.conf',CHROME_DEVEL_SANDBOX:ENGINE+'/chrome-sandbox'}});
let ownerWatch=null,networkWatch=null,phoneWatch=null;
function syncNetworkWatch(){
    if(!allowed||hidden()){clearInterval(networkWatch);networkWatch=null;return;}
    if(networkWatch)return;
    networkWatch=setInterval(()=>{
        if(!allowed||hidden())return;
        let state;try{state=JSON.parse(fs.readFileSync('/var/opt/mgu-browser/network-status.json','utf8'));}catch(e){return;}
        if(state.connected&&(state.updated!==lastNetworkStamp||((!lastNetwork||!lastNetwork.https)&&now()-lastNetworkProbe>15000))){lastNetworkStamp=state.updated;probe();}
    },2000);
}
function refreshPhoneRules(){
    if(allowed&&remote.token)wifi({op:'remoteRules'}).catch(()=>{});
}
function stop(reason){
    clearInterval(ownerWatch);clearInterval(networkWatch);clearInterval(phoneWatch);
    ownerWatch=networkWatch=phoneWatch=null;
    minimized=false;clusterOnly=null;videoEligible=false;webVideo.close();
    allowed=false;remote.stop('closed');frameSender.reset();movie.stop();browser.stop(reason);phase='idle';status();
}
const {RemoteControl}=require('./remote_control');
const remote=new RemoteControl({browser});
const NativeMovie=require('./native_movie'),AudioBridge=require('./browser_audio_bridge');
const movie=new NativeMovie({uid:APP_UID,decoders:'/var/opt/mgu-browser/native-codecs',work:'/var/opt/mgu-browser/work',
    allowed:()=>gate.check().allowed,openDownload:id=>browser.openDownload(id),audio:vehicleAudio?new AudioBridge(vehicleAudio):null,
    takeOver:async()=>{remote.stop('movie');browser.stop('Native movie');await browser.closing;if(browser.shutdownFault)throw browser.shutdownFault;phase='movie';status();},
    ended:value=>{if(phase==='movie'){phase='idle';status();}if(owner)owner.json({event:'movieEnded',value});}});
remote.on('remote',value=>{
    if(value.event==='stopped'){clearInterval(phoneWatch);phoneWatch=null;}
    if(owner)owner.json({event:'remote',value});
    if(value.event==='connected')browser.frontendDrained();
    if(value.event==='display'){frameSender.reset();browser.setPhoneDisplay(value.phoneDisplay);}
});
browser.on('media',m=>{
    videoEligible=!!(m&&m.fullscreen&&m.videoLayer);
    if(!videoEligible)endVideo();
});
for(const event of ['tabSelected','navigation','blocked'])browser.on(event,()=>{
    videoEligible=false;webVideo.close();
});
browser.on('frame',frame=>frameSender.send(frame));
['started','blocked','fault','version','navigation','location','navigationState','loading','input','tabs','tabSelected','media','dialog','files','fileChooser','permission','privacy','find','findOpen','auth','viewport'].forEach(event=>browser.on(event,value=>{if(['navigation','tabSelected','blocked'].includes(event))frameSender.reset();if(owner)owner.json({event,value:event==='fault'?String(value&&value.message||value):value});}));
const diagnostics=process.env.MGU_BROWSER_DIAGNOSTICS==='1';
let writingPerformance=false;
browser.on('performance',value=>{
    if(!diagnostics||writingPerformance)return;
    writingPerformance=true;
    fs.writeFile('/var/opt/mgu-browser/data/render-performance.json',JSON.stringify(value),()=>{writingPerformance=false;});
});
browser.on('started',()=>{
    phase='running';status();
    if(!diagnostics)return;
    const child=browser.child;
    [3000,12000,25000].forEach(ms=>setTimeout(()=>{
        if(child&&browser.child===child)browser.pageInfo().then(r=>{
            if(browser.child===child)fs.writeFile('/var/opt/mgu-browser/data/page-diagnostic.json',r.result.value,()=>{});
        }).catch(()=>{});
    },ms));
});
browser.on('fault',e=>{phase='fault';status();console.error(e.message);});
browser.on('diagnostic',text=>{
    if(/sandbox|FATAL|browser-exit|error while loading|symbol lookup|\[page/i.test(text)){
        const file='/var/opt/mgu-browser/data/engine-diagnostic.log';
        try{if(!fs.existsSync(file)||fs.statSync(file).size<65536)fs.appendFileSync(file,text.trim().slice(0,1600)+'\n');}catch(e){}
        console.error(text.trim().slice(0,800));
    }
});
// Keep the old path usable across separate frontend and service upgrades.
// Only systemd owns the real listener in /run. The backend still accepts
// exactly one authenticated app UID, even on the group-accessible socket.
try{fs.unlinkSync(SOCKET);}catch(e){if(e.code!=='ENOENT')throw e;}
if(activated)fs.symlinkSync(LISTENER,SOCKET);
let shuttingDown=false,idleTimer=null,requests=0;
function scheduleIdle(delay){
    if(!activated||owner||shuttingDown)return;
    clearTimeout(idleTimer);
    const timer=idleTimer=setTimeout(async()=>{
        if(owner||shuttingDown)return;
        if(requests||movie.active||browser.child)return scheduleIdle(1000);
        await Promise.all([browser.closing,browser.storageChange,profileStore.operation]).catch(()=>{});
        // Failed saves retain a recoverable profile in the private mount.
        // Never unmount it just to reclaim RAM.
        if(idleTimer!==timer||owner||shuttingDown||browser.recoveryProfile||browser.shutdownFault)return;
        if(requests||movie.active||browser.child)return scheduleIdle(1000);
        shuttingDown=true;server.close();remote.destroy();process.exit(0);
    },delay);
}
let lastProbe=null;
function probe(){
    if(lastProbe)return lastProbe;
    lastNetworkProbe=now();
    lastProbe=networkProbe().then(result=>{
        lastProbe=null;if(!allowed)return;
        lastNetwork=result;
        fs.writeFileSync('/var/opt/mgu-browser/data/network-status.json',JSON.stringify(result));
        if(owner)owner.json({event:'network',value:result});
    }).catch(()=>{lastProbe=null;});
}
const server=net.createServer(socket=>{
    let uid;try{uid=peer.peerUid(socket._handle.fd);}catch(e){socket.destroy();return;}
    if(uid!==APP_UID||owner||shuttingDown){socket.destroy();return;}
    clearTimeout(idleTimer);
    const channel=owner=new Channel(socket);channel.json({event:'ready',value:{videoLayer:!!webVideo.codec,minimize:true}});
    if(lastNetwork)channel.json({event:'network',value:lastNetwork});
    status();
    channel.on('closed',()=>{if(owner===channel){owner=null;stop('Browser-App getrennt');scheduleIdle(channel.exitRequested?0:5000);}});
    socket.on('drain',()=>{if(owner===channel)browser.frontendDrained();});
    channel.on('frame',()=>socket.destroy());
    channel.on('json',async message=>{
        if(owner!==channel||shuttingDown)return;
        if(!message||typeof message!=='object')return socket.destroy();
        if(message.op==='keyframe'){frameSender.reset();return;}
        if(message.op==='state'){if(message.frames===2){channel.frameProtocol=2;channel.frameRects=message.frameRects===true;}
            if(typeof message.allowed!=='boolean'||!Number.isInteger(message.generation)||message.generation<0||message.generation>0xffffffff)return socket.destroy();
            // Minimize retains an existing browser without center input or
            // output. Cluster playback still requires its own confirmed source.
            const source=message.clusterOnly||null;
            const minimize=message.minimized===true;
            if(minimize&&(source||!allowed||!message.allowed||!browser.child||movie.active))return socket.destroy();
            if(source&&(!allowed||!message.allowed||!browser.hasClusterSource(source)))return socket.destroy();
            const returning=hidden()&&!minimize&&!source;
            const resume=returning||(!minimize&&!source&&channel.holdFrames&&message.holdFrames!==true);
            channel.holdFrames=message.holdFrames===true;
            if(source!==clusterOnly||minimized!==minimize){
                clusterOnly=source;minimized=minimize;frameSender.reset();
                if(hidden())remote.stop('hidden');
            }
            const changed=allowed!==(message.allowed===true)||generation!==(Number(message.generation)>>>0);
            const next=message.allowed===true;generation=Number(message.generation)>>>0;updated=now();
            if(allowed&&!next)stop('Browser nicht im Vordergrund');
            const entering=next&&!allowed;
            allowed=next;if(changed)status();
            if(entering){
                channel.exitRequested=false;
                ownerWatch=setInterval(()=>{if(!gate.check().allowed)stop('Browser-App antwortet nicht');else movie.watch();},100);
            }
            if(changed||returning||hidden()&&networkWatch)syncNetworkWatch();
            if(hidden()||changed)webVideo.close();
            if(next&&resume)browser.frontendDrained(returning);
            if(entering&&(!lastNetwork||now()-lastNetworkProbe>15000))probe();
            return;
        }
        if(!Number.isInteger(message.id))return socket.destroy();
        const clusterFrame=clusterOnly&&message.op==='clusterVideoFrame'&&message.sourceTab===clusterOnly;
        const audioMaintenance=message.op==='audioStatus'||message.op==='audioRoute'&&message.enabled===false;
        if(hidden()&&message.op!=='stop'&&!clusterFrame&&!audioMaintenance)
            return channel.json({id:message.id,error:'Browser nicht im Vordergrund'});
        requests++;
        try{
            let result;
            switch(message.op){
                case 'network':result=await networkProbe();break;
                case 'start':if(movie.active)throw new Error('Close the native movie first');result=await browser.start(message.url,message.options);break;
                case 'navigate':result=await browser.navigate(message.url);break;
                case 'tap':result=await browser.tap(message.x,message.y,message.options);break;
                case 'hover':result=await browser.hover(message.x,message.y,message.modifiers);break;
                case 'drag':result=await browser.drag(message.points,message.options);break;
                case 'key':result=await browser.key(String(message.key).slice(0,30),message.modifiers||message.shift===true);break;
                case 'text':result=await browser.text(message.text,message.options);break;
                case 'fillStructured':result=await browser.fillStructured(message.value);break;
                case 'scroll':result=await browser.scroll(message.delta,message.options);break;
                case 'dialogState':result=browser.dialogState();break;
                case 'authStatus':result=browser.authStatus();break;
                case 'authReply':try{result=await browser.authReply(message.authId,{username:message.username,password:message.password,cancel:message.cancel});}finally{message.password=null;}break;
                case 'dialogReply':result=await browser.dialogReply(message.dialogId,message.accept,message.promptText);break;
                case 'files':result=browser.fileStatus();break;
                case 'webVideo':
                    if(!message.token){endVideo();break;}
                    browser.requireAllowed();
                    if(!videoEligible||movie.active||browser.phoneDisplay||message.generation!==generation)throw Error('Video layer unavailable');
                    webVideo.open(message.token);break;
                case 'moviePrepare':result=await movie.prepare(message.downloadId,message.token);break;
                case 'moviePlay':movie.play(message.token);break;
                case 'movieAudio':result=await movie.route(message.token,message.enabled,message.preferPath);break;
                case 'movieStop':
                    if(typeof message.token!=='string')throw new Error('Invalid movie surface');
                    await movie.stop(message.token);break;
                case 'cancelDownload':result=await browser.cancelDownload(message.downloadId);break;
                case 'deleteDownload':result=await browser.deleteDownload(message.downloadId);break;
                case 'cancelFileChooser':result=await browser.cancelFileChooser(message.chooserId);break;
                case 'permissionStatus':result=await browser.permissionStatus();break;
                case 'permissionSet':result=await browser.permissionSet(message.name,message.setting,message.expectedOrigin);break;
                case 'permissionAnswer':result=await browser.permissionAnswer(message.permissionId,message.setting);break;
                case 'findText':result=await browser.findText(message.query,message.options);break;
                case 'clearFind':result=browser.clearFind();break;
                case 'back':result=await browser.back(message.preserve===true);break;
                case 'forward':result=await browser.forward(message.preserve===true);break;
                case 'reload':result=await browser.reload();break;
                case 'stopLoading':result=await browser.stopLoading();break;
                case 'resize':result=await browser.resize(message.width,message.height,message.zoom,message.capture);break;
                case 'newTab':result=await browser.newTab(message.url);break;
                case 'selectTab':result=await browser.selectTab(message.tabId);break;
                case 'closeTab':result=await browser.closeTab(message.tabId);break;
                case 'clearTab':result=await browser.clearTab();break;
                case 'pageSelect':result=await browser.selectVisible();break;
                case 'pageFocus':result=await browser.focusPage(message.delta);break;
                case 'pagePress':result=await browser.pressPage();break;
                case 'pageLeave':result=await browser.leavePage();break;
                case 'mediaAction':result=await browser.mediaAction(message.action);break;
                case 'mediaFocus':result=await browser.focusMediaControl(message.delta);break;
                case 'mediaPress':result=await browser.pressMediaControl();break;
                case 'mediaCapabilities':result=await browser.mediaCapabilities();break;
                case 'clusterVideoFrame':
                    if(!movie.active)result=await browser.clusterVideoFrame(message.sourceTab);
                    return channel.clusterReply(message,result);
                case 'releaseClusterSource':browser.releaseClusterSource();break;
                case 'audioTest':result=await browser.audioTest();break;
                case 'audioStatus':result=movie.active&&movie.options.audio?movie.options.audio.status():browser.audioStatus();break;
                case 'audioRoute':result=await browser.audioRoute(message.enabled,message.preferPath);break;
                case 'privacyStatus':result=await browser.privacyStatus();break;
                case 'privacyConfigure':result=await browser.privacyConfigure(message.prefs);break;
                case 'vaultUnlock':try{result=await browser.vaultUnlock(message.password);}finally{message.password=null;}break;
                case 'clearBrowserData':result=await browser.clearBrowserData(message.kind);break;
                case 'vaultList':result=await browser.vaultList();break;
                case 'vaultSave':result=await browser.vaultSave();break;
                case 'vaultFill':result=await browser.vaultFill(message.loginId);break;
                case 'vaultRemove':result=await browser.vaultRemove(message.loginId);break;
                case 'locale':result=await browser.setLocale(message.locale,message.tablet);break;
                case 'wifiStatus':result=await wifi({op:'status'});break;
                case 'wifiConnect':result=await wifi({op:'connect',ssid:message.ssid,password:message.password});message.password=null;break;
                case 'wifiReconnect':result=await wifi({op:'reconnect'});break;
                case 'wifiScan':result=await wifi({op:'scan'});break;
                case 'remotePreviewStart':
                    if(movie.active)throw Error('Close the native movie first');
                    result=remote.startPreview();break;
                case 'remotePreviewStop':remote.endPreview();break;
                case 'remotePreviewFrame':
                    return channel.clusterReply(message,remote.previewFrame(message.key));
                case 'remoteStart':
                    browser.requireAllowed();
                    if(movie.active)throw new Error('Close the native movie first');
                    result=await remote.start();
                    if(allowed&&remote.token){
                        refreshPhoneRules();
                        if(!phoneWatch)phoneWatch=setInterval(refreshPhoneRules,5000);
                    }
                    break;
                case 'remoteStop':result=remote.stop('user');break;
                case 'remoteDisplayReturn':remote.setPhoneDisplay(false);result=remote.status();break;
                case 'remoteStatus':result=remote.status();break;
                case 'contentBlocking':result=await browser.setContentBlocking(message.enabled===true);break;
                case 'stop':channel.exitRequested=message.exit===true;stop('Browser geschlossen');break;
                default:throw new Error('Unbekannter Browser-Befehl');
            }
            channel.json({id:message.id,result:result||{}});
        }catch(e){channel.json({id:message.id,error:e.message});}
        finally{requests--;}
    });
});
server.listen(activated?{fd:4}:SOCKET,()=>{
    if(!activated){fs.chmodSync(SOCKET,0o660);fs.chownSync(SOCKET,SERVICE_UID,APP_UID);}
    status();scheduleIdle(30000);
    if(process.env.MGU_BROWSER_STATUS_FD==='3')fs.writeSync(3,'MGU_BROWSER_BACKEND_READY\n');
    console.log('Browser backend ready for the registered Browser frontend');
});
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,async()=>{if(shuttingDown)return;shuttingDown=true;remote.destroy();stop('Backend beendet');if(owner)owner.socket.destroy();server.close();const timeout=setTimeout(()=>process.exit(0),18000);timeout.unref();await Promise.all([browser.closing,movie.stop()]);process.exit(0);});
