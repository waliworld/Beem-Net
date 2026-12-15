'use strict';
const nativeBridge=require('./native_image_bridge');nativeBridge.install();
const mgu=require('./kit/mgu'),{setImage,OP}=require('./kit/record');
const Gate=require('./visibility_gate'),Browser=require('./browser_client'),Controller=require('./browser_controller');
const ParkGate=require('./park_gate'),{watchParkSignals}=require('./vehicle_signals');
const DisplayAdmin=require('./display_admin');
const {BrowserState,inputURL,ZOOMS}=require('./browser_state'),icon=require('./browser_icons'),installLayout=require('./browser_layout');
const {BrowserLocale}=require('./browser_locale');
const VehicleAudio=require('./browser_vehicle_audio');
const shutdown=require('./browser_shutdown');
const QR=require('./qr_code'),mapLinks=require('./map_links');
const BrowserChrome=require('./browser_chrome');
const {createSurface}=require('./movie_surface');
const ClusterVideo=require('./cluster_video'),{youtubeVideoURL}=require('./cluster_video_source');
const {URL}=require('url');
// W: the page's logical width - 1600 as the browser was laid out; wider where the screen is (iDrive 8: 1960),
// set from the layout before each frame, so the bar, the tabs and the page reach from edge to edge
let W=1600;const H=520,IMAGE=700,QR_IMAGE=701,ROUTE_IMAGE=702,BAR=68,TABS=50,SIDE=600,TOOL=52;
const {colors:C,surfaces,fit}=require('./browser_theme');
const displayURL=value=>String(value||'').replace(/^https:\/\//,'').split(/[?#]/)[0];
mgu.run({async start(ctx){
    const {ui,log}=ctx,store=new BrowserState(ctx.dataDir,{deferHistory:true}),gate=new Gate();
    const emulator=process.env.MGU_EMULATOR_MODE==='1';
    const admin=new DisplayAdmin();
    let park=null,background=false,clusterPin=null;
    function parkedState(){
        const state=emulator?{allowed:true,centerAllowed:true}:park?park.check(gate.check().allowed||background):{allowed:false,centerAllowed:false};
        if(admin.pending&&(panel!=='admin'||phoneDisplay||closing))admin.clear();
        if(admin.until||admin.pending){
            const testing=admin.cluster,pending=admin.pending;
            admin.sync(state);
            if(pending&&!admin.pending){
                // The shortcut panel shows the live reason. Never leave a
                // different, generic unlock action under the driver's finger.
                panel=testPanel(pending);
                if(ctx.display)ctx.display.focusKey='tgt:'+(pending==='cluster'?'source-back':'passenger-video-back');
            }
            if(testing&&!admin.cluster)returnToMaps();
        }
        return state;
    }
    // Only the local presentation decision sees test permissions. The
    // persistent passenger acknowledgement still needs actual Park.
    const clusterAllowed=()=>parkedState().allowed||admin.cluster;
    const pictureAllowed=()=>gate.check().allowed&&(parkedState().centerAllowed||store.data.passengerVideo||admin.passenger);
    installLayout(ctx.display);
    let frame=null,page=null,currentURL='',title='',webMode=false,landing=true,panel=null,keyboard=null,draft='',replaceDraft=false;
    let keyMode='abc',upper=false,starting=false,loading=false,canBack=false,canForward=false,serviceReady=false,pendingLaunch=true;
    let closing=false,wasVisible=false,hadPicturePermission=false,reading=false,lastAction=Date.now(),toast='',toastUntil=0,resized='',resizeRetry=0,listTab='quick',listOffset=0;
    let hadForeground=false,resumeAt=0;
    let editable=false,password=false,inputType='',multiline=false,tipLabels={};
    let findBar=false,findState={active:false,query:'',found:false};
    let tabs=[],activeTab='',wifiState={},wifiSSID='',wifiPassword='',wifiBusy=false,wifiInternet=null,wifiPoll=0;
    let media={fullscreen:false},mediaIndex=1,mediaUntil=0;
    let videoBusySince=0,videoBusyAt=0,videoReduced=false,videoProfile=false;
    let resizeWork=null,failedSize='',resizeFailures=0;
    let movie=null,movieClosing=null,movieAudioToken=null;
    let clusterSource='maps',sourceBack='streaming',clusterStarting=false;
    let watchURL='',watchId='',resumeAtSecond=0,retrying=false;
    const playbackIssues={network:'Netzwerkfehler',decode:'Videofehler',player:'Playerfehler',stalled:'Video hängt'};
    function watchVideo(){
        if(watchURL!==currentURL){
            watchURL=currentURL;
            const next=youtubeVideoURL(currentURL)?new URL(currentURL).searchParams.get('v'):'';
            if(next!==watchId)resumeAtSecond=0;
            watchId=next;
        }
        return watchId;
    }
    const clusterLabels={
        maps:'Navigation', follow:'Video (Maps-Layout)', host:'Video (Design)', slot:'Video (Kartenfeld)'
    };
    const clusterReasons={
        navigation:'Navigation ausgewählt.',
        'park-required':'Video nur im Stand und in P.',
        'app-hidden':'Beem-Net ist nicht mehr im Vordergrund.',
        'settings-open':'Das Kombi-Video pausiert in den Einstellungen.',
        'fullscreen-required':'YouTube im Vollbild starten.',
        paused:'Das Webvideo ist pausiert.',
        'renderer-connecting':'Verbindung zum Kombi-Renderer wird aufgebaut.',
        'renderer-missing':'Der Kombi-Renderer ist nicht erreichbar.',
        'renderer-disconnected':'Die Verbindung zum Kombi-Renderer wurde getrennt.',
        'renderer-timeout':'Der Kombi-Renderer hat nicht geantwortet.',
        'renderer-protocol':'Der Kombi-Renderer hat ungültige Daten gesendet.',
        'renderer-unsupported':'Der Kombi-Renderer bietet keine passende Anzeige an.',
        'renderer-refused':'Der Kombi-Renderer hat das Video abgelehnt.',
        'renderer-quarantine':'Der Kombi-Renderer hat das Video zum Schutz gestoppt.',
        'waiting-window':'Warte auf ein Kartenfenster im Kombiinstrument.',
        'waiting-hold':'Warte auf die Freigabe von Maps on Cluster.',
        'waiting-frame':'Warte auf ein Videobild.',
        'frame-lost':'Es kommen keine neuen Videobilder an.',
        'layout-changed':'Das Kartenlayout wurde geändert.',
        'capture-error':'Das Videobild konnte nicht übernommen werden.',
        playing:'Video wird im Kombiinstrument angezeigt.',
        disabled:'Karten im Kombiinstrument zuerst in Maps on Cluster einschalten.',
        busy:'In Maps zuerst Beem-Net Video wählen.',
        'no-window':'Maps on Cluster meldet kein aktives Kartenfenster.',
        unsupported:'Maps on Cluster und seine Dienste im MGU Store aktualisieren.',
        unavailable:'Die Verbindung zu Maps on Cluster ist nicht verfügbar.'
    };
    const clusterReasonText=reason=>clusterReasons[reason]||'Kombi-Video ist hier nicht verfügbar.';
    let rendererSnapshot=null;
    let mediaCaps=null,mediaBusy=false,audioBusy=false;
    let vehicleAudioStatus={reason:'idle'},audioWanted=false,audioSync=null,audioNote='',audioRetries=0,audioRetryTimer=null,audioKnownUntil=0,audioUnknownTimer=null;
    let wifiNetworks=[],wifiScanning=false,wifiScanError='',wifiOffset=0,wifiStatusWork=null,wifiRevision=0;
    let remoteState=null,remoteBusy=false,remoteQR='',remotePoll=0,remoteStatusWork=null,remoteRevision=0,phoneDisplay=false;
    let privacyState=null,privacyBusy=false,logins=[],loginOffset=0,privacyConfirmation=null,vaultSetup='',storageIssue='';
    const videoActions=['back','toggle','forward','mute','exit'];
    const browser=new Browser({gate,frameInFlight:nativeBridge.frameInFlight,foregroundOnly:true});
    const syncPreferences=language=>browser.syncPreferences(language,store.data.blockAds===true,store.data.tablet);
    const locale=new BrowserLocale(ctx.app,language=>{if(serviceReady&&gate.check().allowed)safe(()=>syncPreferences(language));});
    const ascii=s=>locale.text(s);
    const makeCanvas=ctx.canvas.bind(ctx);
    ctx.canvas=(w,h)=>{
        const canvas=makeCanvas(w,h);
        if(!canvas.browserTextLocalized){
            const text=canvas.text.bind(canvas);
            canvas.text=(value,x,y,size,color,options)=>text(options&&options.literal?String(value):locale.text(value),x,y,size,color,options);
            canvas.browserTextLocalized=true;
        }
        return canvas;
    };
    const activity=()=>{lastAction=Date.now();};
    let busyNoted=0;
    const note=message=>{
        // (the engine did not answer in time: it is busy. Upstream showed every such timeout - "Runtime.evaluate:
        // Zeitlimit" - which on a heavy page is one after another)
        if(/^[A-Za-z]+\.[A-Za-z]+: Zeitlimit$/.test(String(message))){if(Date.now()-busyNoted<60000)return;busyNoted=Date.now();message='Die Seite ist ausgelastet ...';}
        toast=message;toastUntil=Date.now()+3300;};
    store.onError=note;
    const safe=task=>Promise.resolve().then(typeof task==='function'?task:()=>task).catch(e=>{note(e.message);log.warn(e.message);});
    let promptId='',keyboardAuthId='';
    const chrome=new BrowserChrome({browser,button,text:ascii,close:()=>{panel='settings';},openRemote:()=>openRemote(false),
        playMovie:openMovie,movieAllowed:()=>pictureAllowed()&&nativeBridge.movieSupported(ctx.display),
        editPrompt:value=>{keyboard='browser-prompt';draft=value;replaceDraft=true;keyMode='abc';upper=false;webMode=false;activity();if(ctx.display)ctx.display.focusKey='tgt:key-0-0';},
        editAuth:(id,field,value)=>{keyboardAuthId=id;keyboard='browser-auth-'+field;draft=value;replaceDraft=true;keyMode='abc';upper=false;webMode=false;activity();if(ctx.display)ctx.display.focusKey='tgt:key-0-0';},
        changed:()=>{
            const next=chrome.dialog&&chrome.dialog.id||chrome.auth&&chrome.auth.id||chrome.permission()&&chrome.permission().id||chrome.filesState.chooser&&chrome.filesState.chooser.id||'';
            if(next!==promptId){promptId=next;browser.cancelController();webMode=false;reading=false;activity();if(String(keyboard).indexOf('browser-')===0){keyboard=null;draft='';keyboardAuthId='';}if(ctx.display&&next)ctx.display.focusKey='tgt:'+(chrome.dialog?'browser-dialog-accept':chrome.auth?'browser-auth-username':chrome.permission()?'browser-permission-deny':'browser-chooser-phone');}
        }
    });
    const nativePrompt=()=>chrome.modal()&&panel!=='remote';
    const onSource=()=>!!clusterPin&&activeTab===clusterPin.tab;
    // The page snapshot can lose sight of an inline video after scrolling.
    // The capture itself always checks the pinned element's own pause state.
    const sourcePaused=()=>onSource()&&media.hasMedia&&media.paused===true&&!media.playing;
    const canContinue=()=>!!(clusterPin&&clusterSource!=='maps'&&!closing&&!movie&&!phoneDisplay&&
        !admin.cluster&&parkedState().allowed&&!sourcePaused()&&
        (background||clusterVideo.layer)&&process.uptime()-clusterPin.last<2);
    // A desktop picture is arbitrary content. It gets neither the passenger
    // permission nor a background pin, even when the desktop runs a map.
    let preview=null;
    const previewAllowed=()=>panel==='remote'&&remoteState&&remoteState.active&&remoteState.address&&
        !closing&&!movie&&!phoneDisplay&&!background&&!clusterStarting&&!clusterPin&&
        clusterSource==='maps'&&gate.check().allowed&&parkedState().allowed;
    function endPreview(){
        if(!preview)return;
        preview=null;
        clusterVideo.stop();
        browser.request('remotePreviewStop').catch(()=>{});
    }
    async function startPreview(){
        if(preview||!previewAllowed()||clusterVideo.retiring)return;
        const session=preview={until:process.uptime()+120};
        clusterVideo.reset();
        try{
            const result=await browser.request('remotePreviewStart');
            if(preview!==session)return;
            if(!previewAllowed())return endPreview();
            session.key=result.key;
        }catch(error){endPreview();throw error;}
    }
    async function captureCluster(){
        if(preview){
            const result=await browser.request('remotePreviewFrame',{binary:true,key:preview.key});
            return result.waiting?'waiting':result.atlas;
        }
        const pin=clusterPin,tab=activeTab,id=watchVideo(),socket=clusterVideo.socket;
        const atlas=await browser.clusterVideoFrame(pin?pin.tab:undefined);
        if(socket!==clusterVideo.socket||clusterPin!==pin)return;
        if(atlas&&atlas!=='waiting'){
            if(!pin){
                if(!tab||!id||tab!==activeTab||id!==watchVideo()||!media.fullscreen||media.paused)return;
                clusterPin={tab,id};
            }
            clusterPin.last=process.uptime();
        }
        return atlas;
    }
    const clusterVideo=new ClusterVideo({
        followMaps:()=>!!preview||clusterSource==='follow',
        frameLimit:()=>preview?12:0,
        standalone:()=>clusterSource==='slot',
        allowed:()=>preview?preview.ready&&previewAllowed():clusterSource!=='maps'&&!phoneDisplay&&!closing&&!movie&&(background||gate.check().allowed)&&clusterAllowed()&&
            (clusterPin?!sourcePaused():!background&&!panel&&!nativePrompt()&&media.fullscreen&&!media.paused&&!!watchVideo()),
        capture:captureCluster,
        failed:reason=>{
            endPreview();releasePin();clusterSource='maps';note(clusterReasonText(reason));
        }
    });
    clusterVideo.setSize(store.data.clusterSize);
    function releasePin(){
        if(!clusterPin)return;
        clusterPin=null;
        if(!background&&browser.child)browser.request('releaseClusterSource').catch(()=>{});
    }
    function returnToMaps(reason){endPreview();releasePin();clusterSource='maps';clusterVideo.stop(reason);}
    async function quickCluster(){
        if(clusterStarting)return;
        if(clusterPin||clusterSource!=='maps'&&(media.fullscreen||playbackIssues[media.issue])){returnToMaps();showMedia();return;}
        const tab=activeTab,id=watchVideo();
        const valid=()=>id&&tab===activeTab&&watchVideo()===id&&!panel&&!keyboard&&!nativePrompt()&&
            !landing&&!phoneDisplay&&!movie&&!closing&&pictureAllowed()&&clusterAllowed();
        if(!valid())return;
        clusterStarting=true;
        try{
            if(!media.fullscreen)await browser.mediaAction('fullscreen');
            if(!valid())return;
            if(media.paused)await browser.mediaAction('play');
            if(!valid())return;
            clusterVideo.reset();
            if(clusterSource==='maps')clusterSource='follow';
            showMedia();
            clusterVideo.update();
        }finally{clusterStarting=false;}
    }
    async function retryPlayback(){
        if(retrying||!playbackIssues[media.issue]||!pictureAllowed()||panel||nativePrompt())return;
        retrying=true;
        try{
            if(onSource()){releasePin();clusterVideo.stop();}
            if(watchVideo()&&resumeAtSecond>0){
                const url=new URL(currentURL);
                url.searchParams.delete('start');
                url.searchParams.set('t',resumeAtSecond+'s');
                await browser.navigate(url.href);
            }else await browser.reload();
        }finally{retrying=false;}
    }
    function lockAdmin(){
        if(admin.cluster)returnToMaps();
        admin.lock();
    }
    const testPanel=name=>name==='cluster'?'cluster-source':'passenger-video';
    function testFocus(name){
        if(ctx.display)ctx.display.focusKey='tgt:test-'+name;
    }
    function testStatus(state){
        const retry=admin.retry();
        if(retry)return ascii('Erneut versuchen in')+' '+retry+' s';
        const d=park?park.diagnostics():{};
        if(emulator)return 'Keine Fahrzeugsignale im Emulator';
        if(!d.speedLive)return 'Geschwindigkeitssignal offline';
        if(!d.gearLive)return 'Getriebesignal offline';
        if(state.conflict)return 'Widersprüchliche Gangsignale';
        if(state.gear===false||state.speed>0)return 'Nur im Stand und in P';
        if(state.speed==null)return 'Warte auf Fahrzeuggeschwindigkeit';
        if(state.speedAge>1500)return 'Fahrzeugsignale nicht aktuell';
        if(state.uncertain)return 'Gangsignal nicht eindeutig';
        if(!admin.eligible(state))return 'Fünf Sekunden Stillstand bestätigen';
        return state.gear==='P'?'Parken bestätigt':'Kein P-Signal. Stillstand bestätigt.';
    }
    function testButton(c,name,x,y,state){
        const running=admin[name],cluster=name==='cluster';
        const label=cluster?(running?'Kombi-Test beenden':'Kombi-Test starten'):
            (running?'Mitfahrer-Test beenden':'Mitfahrer-Test starten');
        button(c,x,y,332,42,label,()=>{
            if(panel!==testPanel(name)||closing||phoneDisplay||!gate.check().allowed||nativePrompt())return;
            const current=parkedState();
            // A stale Stop target must never start another test after revocation.
            if(running!==admin[name])return;
            if(admin.until){
                if(admin.toggle(name,current)&&cluster&&running)returnToMaps();
            }else if(admin.requestTest(name,current)){
                panel='admin';findBar=false;
                if(ctx.display)ctx.display.focusKey='tgt:admin-digit-1';
            }
        },'test-'+name,{enabled:admin.eligible(state)&&!admin.retry(),primary:running});
    }
    const audioOptions={signals:ctx.signals,visible:()=>background||gate.check().allowed,
        reading:async()=>{const status=await browser.request('audioStatus');return status.route==='mgu-dynamic'&&status.routeAvailable;},
        requestFocus:async()=>{
            const wanted=()=>audioWanted&&!closing&&ui.isVisible('MAIN');
            if(!wanted())throw new Error('audio-not-visible');
            // Request actual HMI foreground through the SDK. Local focus flags
            // alone would not bring the Browser in front of another app.
            await ui.open('MAIN');
            if(!wanted())throw new Error('audio-not-visible');
            if(ui.hasFocus&&!ui.hasFocus('MAIN'))throw new Error('audio-focus-unavailable');
            visible();
        },
        start:preferPath=>movieAudioToken?browser.request('movieAudio',{token:movieAudioToken,enabled:true,preferPath}):browser.request('audioRoute',{enabled:true,preferPath}),
        stop:()=>movieAudioToken?browser.request('movieAudio',{token:movieAudioToken,enabled:false}).catch(()=>{}):
            browser.child&&gate.check().allowed?browser.request('audioRoute',{enabled:false}):Promise.resolve(),
        onStatus:state=>{
            vehicleAudioStatus=state;
            if(state.connected){audioNote='';audioRetries=0;clearTimeout(audioRetryTimer);audioRetryTimer=null;}
            if(mediaCaps&&mediaCaps.audio)mediaCaps.audio.vehicle=state;
        }
    };
    let vehicleAudio=new VehicleAudio(audioOptions);
    function id8Player(){
        if(!vehicleAudio.dynamic){
            const DynamicAudio=require('./id8_vehicle_audio');
            vehicleAudio=new DynamicAudio(audioOptions);
        }
        return vehicleAudio;
    }
    function syncVehicleAudio(wanted){
        audioWanted=!!wanted;
        if(!audioWanted){
            audioSync=null;clearTimeout(audioUnknownTimer);audioUnknownTimer=null;audioKnownUntil=0;
            clearTimeout(audioRetryTimer);audioRetryTimer=null;audioRetries=0;
            return vehicleAudio.release();
        }
        if(audioSync)return audioSync;
        const work=(async()=>{
            const status=await browser.request('audioStatus');
            if(audioSync!==work||!audioWanted||!gate.check().allowed)throw new Error('audio-not-visible');
            if(status.route==='mgu-dynamic')id8Player();
            if(status.route==='mgu-smartx'||status.route==='mgu-dynamic'){
                if(status.bridgeReady!==true){await vehicleAudio.release();throw new Error('audio-output-unavailable');}
                await vehicleAudio.acquire();
            }else if(status.route==='none')throw new Error('audio-output-unavailable');
        })().then(result=>{if(audioSync===work)audioSync=null;return result;},error=>{if(audioSync===work)audioSync=null;throw error;});
        audioSync=work;return work;
    }
    const audioError=error=>({
        'audio-playlist-refused':'iDrive 8 hat die Wiedergabeliste abgelehnt.',
        'audio-stream-unread':'iDrive 8 hat den Live-Audiostream nicht geöffnet.',
        'audio-source-busy':'Audioquelle konnte nicht übernommen werden.',
        'audio-takeover-refused':'Audioquelle konnte nicht übernommen werden.',
        'audio-takeover-timeout':'Audioquelle wurde nicht rechtzeitig freigegeben.',
        'audio-focus-unavailable':'Browser konnte nicht in den Vordergrund wechseln.',
        'audio-source-unavailable':'Fahrzeug-Audioquelle nicht verfügbar.',
        'audio-service-unavailable':'Fahrzeug-Audiodienst nicht erreichbar.',
        'audio-connect-refused':'Fahrzeug hat die Audioverbindung abgelehnt.',
        'audio-connect-timeout':'Fahrzeug-Audioverbindung nicht bereit.',
        'audio-output-unavailable':'Fahrzeug-Audioausgabe nicht bereit.',
        'audio-route-interrupted':'Fahrzeug-Audio wurde unterbrochen. Wiedergabe pausieren und erneut starten.',
        'audio-sdk-unavailable':'Fahrzeug-Audio wird von dieser Laufzeit nicht unterstützt.'
    })[error.message]||'Fahrzeug-Audio konnte nicht verbunden werden.';
    function audioLabel(audio){
        if(audio&&audio.route==='mgu-dynamic'){
            if(vehicleAudioStatus.connected)return vehicleAudio.preferPath?'iDrive 8 liest lokales Audio. Lautsprecher prüfen.':'iDrive 8 empfängt Audio. Lautsprecher prüfen.';
            if(vehicleAudioStatus.reason==='connecting')return 'Fahrzeug-Audio wird verbunden ...';
            if(vehicleAudioStatus.reason!=='idle')return audioError({message:vehicleAudioStatus.reason});
            return audio.bridgeReady?'Fahrzeug-Audio bereit; startet bei Wiedergabe':'Fahrzeug-Audioausgabe nicht bereit.';
        }
        if(audio&&audio.route==='mgu-smartx'){
            if(vehicleAudioStatus.connected)return 'Fahrzeug-Audiokanal verbunden';
            if(vehicleAudioStatus.reason==='connecting')return 'Fahrzeug-Audio wird verbunden ...';
            if(vehicleAudioStatus.reason==='audio-source-busy')return 'Fahrzeug-Audiokanal bereits belegt';
            if(vehicleAudioStatus.reason==='audio-route-interrupted')return 'Fahrzeug-Audio wurde unterbrochen';
            if(vehicleAudioStatus.reason!=='idle')return 'Fahrzeug-Audioverbindung nicht bereit';
            return audio.bridgeReady?'Fahrzeug-Audio bereit; startet bei Wiedergabe':'Fahrzeug-Audioausgabe nicht bereit.';
        }
        return audio&&audio.routeAvailable?'Audio-Ausgang erkannt; Fahrzeugton unbestätigt':'Kein Audio-Ausgang erkannt';
    }
    const syncAudio=()=>{
        // Retain an existing route without taking HMI focus from another app.
        if(background||movie||movieClosing||audioBusy==='file')return;
        clearTimeout(audioUnknownTimer);audioUnknownTimer=null;
        const now=Date.now();
        const measured=typeof media.pcmActive==='boolean',audible=measured?media.pcmActive:media.audible===true;
        if(audible)audioKnownUntil=now+4000;
        else if(measured||media.activityUnknown!==true)audioKnownUntil=0;
        // A timed-out player query may briefly keep our existing route. It
        // cannot start a new route or hold one indefinitely without evidence.
        const hold=audioWanted&&!audible&&media.activityUnknown===true&&now<audioKnownUntil;
        if(hold){audioUnknownTimer=setTimeout(()=>{audioUnknownTimer=null;syncAudio();},audioKnownUntil-now);if(audioUnknownTimer.unref)audioUnknownTimer.unref();}
        const wanted=gate.check().allowed&&(audioBusy||audible||hold);
        if(wanted&&(audioRetryTimer||audioRetries>=3))return;
        syncVehicleAudio(wanted).catch(e=>{
            if(e.message==='audio-not-visible')return;
            if(audioNote!==e.message){audioNote=e.message;note(audioError(e));log.warn('vehicle audio: '+e.message);}
            if(!wanted||!audioWanted||audioRetryTimer)return;
            if(['audio-route-interrupted','audio-sdk-unavailable','audio-playlist-refused','audio-stream-unread'].includes(e.message)){audioRetries=3;return;}
            if(++audioRetries>=3)return;
            // Audio-only players may emit no further state changes after play.
            // Retry transient route failures while the same audio is wanted.
            audioRetryTimer=setTimeout(()=>{audioRetryTimer=null;syncAudio();},audioRetries*2000);
            if(audioRetryTimer.unref)audioRetryTimer.unref();
        });
    };
    shutdown.register(()=>{
        closing=true;
        lockAdmin();
        store.flushHistory();
        returnToMaps();
        const stop=()=>Promise.all([browser.stop('Browser beendet'),park&&park.close(),controllerInput&&controllerInput.close()]);
        return closeMovie('',false).then(()=>syncVehicleAudio(false)).then(stop,stop);
    });
    async function openMovie(item){
        if(movie||movieClosing||!pictureAllowed()||!nativeBridge.movieSupported(ctx.display))return;
        releaseStream();
        const surface=createSurface(),state=movie={surface,name:item.name,playing:false};
        keyboard=null;findBar=false;webMode=false;page=null;finger=null;pendingLaunch=false;
        ctx.display.focusKey='tgt:movie-close';
        const check=()=>{if(movie!==state||!pictureAllowed()||!nativeBridge.movieSupported(ctx.display))throw new Error('Movie playback is unavailable');};
        try{
            await syncVehicleAudio(false);check();
            const {hasAudio}=await browser.request('moviePrepare',{downloadId:item.id,token:surface.token});check();
            if(hasAudio){
                movieAudioToken=surface.token;audioWanted=true;
                try{await syncVehicleAudio(true);}catch(error){throw new Error(audioError(error));}
                check();
            }
            await browser.request('moviePlay',{token:surface.token});check();
            state.playing=true;
        }catch(error){if(movie===state)await closeMovie(error.message);}
    }
    function closeMovie(error='',reopen=true){
        if(!movie)return movieClosing||Promise.resolve();
        const state=movie;movie=null;
        nativeBridge.dropMovie(ctx.display);
        try{state.surface.remove();}catch(e){log.warn(e.message);}
        if(error)note(error);
        const token=state.surface.token;
        movieClosing=Promise.all([
            syncVehicleAudio(false).catch(e=>log.warn(e.message)),
            browser.request('movieStop',{token}).catch(e=>log.warn(e.message))
        ]).then(()=>{
            movieAudioToken=null;movieClosing=null;
            if(reopen&&!closing&&!browser.child){pendingLaunch=true;launch();}
        });
        return movieClosing;
    }
    function pageSize(w,h){
        const width=store.data.sharp?1280:960,layout=store.data.tablet?960:1280;
        return {width,height:Math.max(200,Math.min(720,Math.round(width*h/w))),zoom:Math.round(store.data.zoom*width/layout)};
    }
    function startBrowser(url,options){
        const display=ctx.display,extra=display&&display.place&&display.place.extra||0;
        const viewport=pageSize(display&&display.browserWidth||W,H+extra-BAR-TABS);
        return browser.start(url,Object.assign({},options,{viewport}));
    }
    async function navigate(value,launchOptions){
        const url=inputURL(value);if(!url){note('Bitte eine gueltige Webadresse eingeben');return;}
        if(onSource()&&browser.child){await browser.newTab(url);return;}
        if(starting)return;starting=true;loading=true;landing=false;keyboard=null;panel=null;reading=false;webMode=false;currentURL=url;activity();
        try{await syncPreferences(locale.language);await(browser.child?browser.navigate(url):startBrowser(url,launchOptions));}
        catch(e){loading=false;note(e.message);if(!frame)landing=true;log.warn(e.message);}
        finally{starting=false;}
    }
    function editURL(purpose){
        browser.cancelController();
        keyboard=purpose||'url';draft=keyboard==='homepage'?store.data.homepage:keyboard==='wifi-ssid'?wifiSSID:keyboard==='wifi-password'?wifiPassword:currentURL;
        replaceDraft=true;keyMode='abc';upper=false;webMode=false;reading=false;activity();
        if(ctx.display)ctx.display.focusKey='tgt:key-0-0';
    }
    function openText(){
        if(!browser.child||!editable){note('Zuerst ein Textfeld auf der Webseite auswaehlen');return;}
        browser.cancelController();
        const structured=['date','month','week','time','datetime-local'].includes(inputType);
        keyboard=structured?'structured':'text';if(structured){draft='';replaceDraft=false;}panel=null;keyMode=structured?'123':'abc';webMode=false;reading=false;activity();
        if(ctx.display)ctx.display.focusKey='tgt:key-0-0';
    }
    function dismissKeyboard(){
        if(keyboard==='area'||keyboard==='destination'){
            if(ctx.display)ctx.display.focusKey='tgt:map-'+keyboard;
            keyboard=null;draft='';replaceDraft=false;activity();return;
        }
        browser.cancelController();if(keyboard==='wifi-password'||String(keyboard).indexOf('vault-')===0||String(keyboard).indexOf('browser-auth-')===0){draft='';vaultSetup='';keyboardAuthId='';}keyboard=null;replaceDraft=false;webMode=false;if(ctx.display)ctx.display.focusKey='tgt:urlbar';activity();}
    async function type(value){
        activity();if(keyboard==='text')return browser.text(value);
        if(replaceDraft){draft='';replaceDraft=false;}draft=(draft+value).slice(0,2048);
    }
    async function finishKeyboard(){
        if(keyboard==='browser-auth-username'||keyboard==='browser-auth-password'){chrome.authValue(keyboardAuthId,keyboard.slice('browser-auth-'.length),draft);draft='';keyboard=null;keyboardAuthId='';return;}
        if(keyboard==='browser-find'){const value=draft;await browser.request('findText',{query:value,options:{caseSensitive:!!findState.caseSensitive}});keyboard=null;draft='';findBar=true;if(ctx.display)ctx.display.focusKey='tgt:find-next';return;}
        if(keyboard==='browser-prompt'){chrome.promptValue(draft);draft='';keyboard=null;return;}
        if(keyboard==='structured'){await browser.fillStructured(draft);draft='';dismissKeyboard();return;}
        if(String(keyboard).indexOf('vault-')===0){
            if(draft.length<12){note('Masterpasswort benötigt mindestens 12 Zeichen');return;}
            if(keyboard==='vault-create'){vaultSetup=draft;draft='';keyboard='vault-confirm';return;}
            if(keyboard==='vault-confirm'&&draft!==vaultSetup){draft='';note('Masterpasswörter stimmen nicht überein');return;}
            const secret=draft;draft='';vaultSetup='';keyboard=null;privacyBusy=true;
            try{setPrivacyState(await browser.request('vaultUnlock',{password:secret}));note('Geschützter Speicher entsperrt');}finally{privacyBusy=false;}return;
        }
        if(keyboard==='text'){dismissKeyboard();return;}
        if(keyboard==='wifi-ssid'||keyboard==='wifi-password'){
            if(keyboard==='wifi-ssid')wifiSSID=draft;else wifiPassword=draft;
            draft='';keyboard=null;activity();return;
        }
        if(keyboard==='area'||keyboard==='destination'){
            const value=draft.trim();
            if(!mapLinks(keyboard==='area'?value:area,keyboard==='area'?'':value)){
                note(locale.language.startsWith('de')?'Gebiet und Ziel prüfen':'Check your area and destination');return;
            }
            if(keyboard==='area'){if(area!==value)destination='';area=value;}else destination=value;
            draft='';keyboard=null;replaceDraft=false;
            if(ctx.display)ctx.display.focusKey='tgt:map-destination';
            return;
        }
        if(keyboard==='homepage'){
            const url=draft.trim()?inputURL(draft):'';if(draft.trim()&&!url){note('Startseitenadresse pruefen');return;}
            if(!store.set('homepage',url))return;
            keyboard=null;note(url?'Startseite gespeichert':'Start ohne feste Seite');activity();return;
        }
        return navigate(draft);
    }
    async function home(){
        activity();reading=false;panel=null;keyboard=null;
        if(store.data.homepage)return navigate(store.data.homepage);
        if(onSource()){await browser.newTab('');return;}
        listTab='quick';listOffset=0;
        landing=true;webMode=false;currentURL='';title='';frame=null;if(browser.child)await browser.clearTab();loading=false;
    }
    async function closeApp(){
        if(canContinue()){await ui.close('MAIN');visible();return;}
        closing=true;pendingLaunch=false;keyboard=null;draft='';vaultSetup='';wifiPassword='';panel=null;frame=null;landing=true;loading=false;
        returnToMaps();await closeMovie('',false);await syncVehicleAudio(false).catch(()=>{});await browser.stop('Browser geschlossen');
        gate.setVisible(false);wasVisible=false;suspend();await ui.close('MAIN');
    }
    function launch(){
        if(!pendingLaunch||!serviceReady||!gate.check().allowed||closing||movie||movieClosing||Date.now()<resumeAt)return;
        pendingLaunch=false;if(browser.child)return;
        const resume=currentURL||store.data.homepage;
        if(resume)safe(()=>navigate(resume,{restore:true}));
        else {landing=true;webMode=false;panel=null;safe(async()=>{await syncPreferences(locale.language);await startBrowser('',{restore:true});});}
    }
    function resetVideoPressure(){videoBusySince=videoBusyAt=0;videoReduced=videoProfile=false;}
    function captureWidth(showPicture,display,now){
        if(store.data.sharp||landing||movie){resetVideoPressure();return 1280;}
        // Responsive artwork and autoplay previews must not change the page's
        // zoom or layout. Hold the capture profile until document replacement.
        if(media.fullscreen&&(media.playerMode||media.hasMedia)||media.playing&&media.playerMode)videoProfile=true;
        const gpu=display&&display.gpu;
        if(showPicture&&!videoReduced&&gpu&&gpu.native&&display.active('MAIN')){
            const queued=gpu.sock&&gpu.sock.bufferSize>0;
            const late=gpu.waiting&&now-display.lastSent>=100;
            if(now-videoBusyAt>350)videoBusySince=0;
            if(queued||late){
                if(!videoBusySince)videoBusySince=now;
                videoBusyAt=now;
                if(now-videoBusySince>=500)videoReduced=true;
            }
        }
        // Busy scrolling can saturate the same socket as a movie. Reduce
        // only the capture, and keep text at the higher of the two sizes.
        if(!videoProfile)return videoReduced?768:1280;
        return videoReduced?640:768;
    }
    function resetResize(){resizeWork=null;resized=failedSize='';resizeRetry=resizeFailures=0;}
    function resizeView(width,height,zoom,capture,now){
        const key=[width,height,zoom,capture].join(':');
        if(key===resized||resizeWork||key===failedSize&&(now<resizeRetry||resizeFailures>=3))return;
        const work=resizeWork={};
        safe(async()=>{
            try{
                await browser.resize(width,height,zoom,capture);
                if(resizeWork===work){resized=key;failedSize='';resizeRetry=resizeFailures=0;}
            }catch(error){
                if(resizeWork!==work)return;
                if(failedSize!==key)resizeFailures=0;
                failedSize=key;resizeFailures++;resizeRetry=Date.now()+resizeFailures*1000;
                if(resizeFailures===3)throw error;
            }finally{if(resizeWork===work)resizeWork=null;}
        });
    }
    let renderLoop,lastWebDraw,lastMenuKey,visibilityTimer,controllerInput;
    function syncFrameDemand(display,picture,received){
        if(!browser.setFrameHold||background)return;
        const gpu=display&&display.gpu;
        const busy=gpu&&gpu.native&&gpu.sock&&display.active('MAIN')&&
            (gpu.sock.bufferSize>0||received&&gpu.waiting);
        // An incoming image while the renderer is waiting is enough to
        // draw on its next tick. Don't build up more RGBA work behind it.
        // The regular draw (including the kit's fallback tick) reopens it.
        browser.setFrameHold(!!(busy||!picture||movie||panel||landing||nativePrompt()));
    }
    function releaseImage(id){
        // Keep the renderer's version counter so a new picture cannot be
        // mistaken for the previous upload. Drop the full RGBA and patch.
        setImage(id,1,1,Buffer.alloc(4));nativeBridge.markDirty(id,null);
    }
    // Keep the page alive for sound, seek, subtitles, phone and cluster.
    // Switch the image only after the renderer's first complete frame.
    let videoCap=false,streamSurface=null,videoRetry=0;
    function releaseStream(notifyBackend=true){
        const surface=streamSurface;
        if(!surface)return;
        streamSurface=null;lastWebDraw=null;
        if(surface.ready)nativeBridge.dropMovie(ctx.display);
        if(notifyBackend&&browser.channel&&!browser.clusterOnly&&gate.check().allowed)
            browser.request('webVideo',{token:null}).catch(()=>{});
        try{surface.remove();}catch(e){log.warn(e.message);}
    }
    function syncStream(show,display,now){
        if(!videoCap||!media.videoLayer||!media.fullscreen||!show||!frame||!resized||resizeWork||
            !nativeBridge.movieSupported(display)||!display.active('MAIN')||landing||panel||keyboard||
            nativePrompt()||findBar||movie||background||closing||phoneDisplay){
            releaseStream();return false;
        }
        if(!streamSurface&&now>=videoRetry){
            try{
                const s=streamSurface=createSurface();
                s.started=now;
                browser.request('webVideo',{token:s.token,generation:browser.generation}).catch(()=>{
                    if(streamSurface===s){videoRetry=Date.now()+30000;releaseStream();}
                });
            }catch(ignore){videoRetry=now+30000;releaseStream();}
        }
        if(streamSurface&&!streamSurface.ready&&now-streamSurface.started>2000){
            videoRetry=now+10000;releaseStream();
        }
        return !!(streamSurface&&streamSurface.ready);
    }
    browser.on('videoLayer',v=>{
        if(!streamSurface||!v||v.token!==streamSurface.token)return;
        if(!v.ready){videoRetry=Date.now()+1500;releaseStream(false);}
        else {streamSurface.ready=true;lastWebDraw=null;}
        if(renderLoop&&renderLoop.kick)renderLoop.kick();
    });
    function releaseCenter(){
        releaseStream();
        lockAdmin();
        lastWebDraw=lastMenuKey=null;frame=null;page=null;finger=null;
        if(controllerInput){Promise.resolve(controllerInput.close()).catch(()=>{});controllerInput=null;}
        remoteRevision++;remoteQR='';remoteState=null;
        releaseImage(IMAGE);releaseImage(QR_IMAGE);clearRoute();
    }
    function suspend(){
        background=false;releaseCenter();
        clearInterval(visibilityTimer);visibilityTimer=null;
        serviceReady=false;
        if(browser.setForeground)browser.setForeground(false);
        if(park){park.close().catch(()=>{});park=null;}
    }
    const visible=()=>{
        const v=ui.isVisible('MAIN')&&(!ui.hasFocus||ui.hasFocus('MAIN'));
        // Only a live, parked feed may retain its existing service connection.
        // The center input gate stays closed and vehicle signals stay live.
        if(!v&&wasVisible&&canContinue()){
            background=true;browser.setClusterOnly(clusterPin.tab);
            releaseCenter();
        }
        if(!v&&background&&!canContinue()){
            returnToMaps(parkedState().allowed?'app-hidden':'park-required');
            suspend();syncVehicleAudio(false).catch(()=>{});
        }
        if(v&&!wasVisible){
            closing=false;
            if(!emulator&&!park)park=watchParkSignals(ctx.signals,new ParkGate(),log);
            if(!controllerInput)controllerInput=controller.connect(ctx,nativeBridge,()=>gate.check().allowed&&!closing,emulator);
            if(!visibilityTimer)visibilityTimer=setInterval(visible,100);
            if(browser.setForeground)browser.setForeground(true);
        }
        gate.setVisible(v);if(controllerInput)controllerInput.sync();
        if(v&&background){
            background=false;browser.setClusterOnly(null);syncAudio();
        }
        const picture=pictureAllowed();
        if(clusterSource!=='maps'&&(!v&&!background||!clusterAllowed())){
            returnToMaps(v?'park-required':'app-hidden');
        }
        if(preview){
            const failure=clusterVideo.lastStop;
            if(!previewAllowed()||failure||!preview.ready&&process.uptime()>=preview.until){
                endPreview();
                if(failure)note(clusterReasonText(failure.reason));
            }
        }
        clusterVideo.update();
        if(movie&&(!picture||!nativeBridge.movieSupported(ctx.display)))closeMovie();
        if(!picture&&hadPicturePermission){page=null;finger=null;browser.cancelController();}
        hadPicturePermission=picture;
        if(!v&&wasVisible&&!background){suspend();syncVehicleAudio(false).catch(()=>{});}
        if(v&&!wasVisible){
            resumeAt=hadForeground?Date.now()+600:0;hadForeground=true;
            pendingLaunch=true;
        }
        wasVisible=v;if(v&&pendingLaunch)launch();
    };
    browser.on('ready',caps=>{videoCap=!!(caps&&caps.videoLayer);serviceReady=true;resized='';if(!browser.child){pendingLaunch=true;if(!frame)landing=true;}launch();});
    browser.on('frame',f=>{
        if(phoneDisplay||background)return;
        frame=f;setImage(IMAGE,f.width,f.height,f.rgba);nativeBridge.markDirty(IMAGE,f.dirty,f.patch);
        // An idle GPU loop otherwise polls for a picture every 16 ms.
        const display=ctx.display;
        syncFrameDemand(display,pictureAllowed(),true);
        if(renderLoop&&renderLoop.kick&&page&&!panel&&!keyboard&&display&&display.active&&display.active('MAIN')&&
            display.gpu.native&&!display.gpu.waiting)renderLoop.kick();
    });
    browser.on('started',()=>{landing=!currentURL;resized='';activity();safe(()=>syncPreferences(locale.language));safe(async()=>setPrivacyState(await browser.request('privacyStatus')));});
    browser.on('remote',v=>{
        if(!v)return;
        if(v.event==='preview'){
            if(preview&&preview.key&&preview.key===v.key&&previewAllowed()){
                preview.ready=true;
                clusterVideo.update();
            }
            return;
        }
        if(v.event==='connected'||v.event==='opened'||v.event==='display'||v.event==='stopped')endPreview();
        if(v.event==='connected'){if(remoteState)remoteState.phoneConnected=true;note('Handy verbunden');if(panel==='remote'){panel=null;landing=landing&&!currentURL;}}
        else if(v.event==='opened'){note('Link vom Handy geöffnet');if(panel==='remote'||panel==='maps'){panel=null;keyboard=null;draft='';}}
        else if(v.event==='display')setPhoneDisplay(v.phoneDisplay===true);
        else if(v.event==='stopped'){remoteRevision++;remoteState=null;remoteQR='';setPhoneDisplay(false);}
    });
    function setPhoneDisplay(active){
        if(phoneDisplay===active)return;
        releaseStream();phoneDisplay=active;frame=page=finger=null;lastWebDraw=lastMenuKey=null;
        browser.cancelController();clusterVideo.stop();
        if(active){lockAdmin();panel=keyboard=null;draft='';findBar=false;reading=false;}
        webMode=active||landing?false:'scroll';
        if(ctx.display)ctx.display.focusKey=active?'tgt:remote-display-return':null;
        if(renderLoop&&renderLoop.kick)renderLoop.kick();
    }
    browser.on('tabs',value=>{
        tabs=value;activeTab=(tabs.find(t=>t.active)||{}).id||'';
        if(clusterPin){
            const source=tabs.find(t=>t.id===clusterPin.tab);
            if(!source||!youtubeVideoURL(source.url)||new URL(source.url).searchParams.get('v')!==clusterPin.id)returnToMaps();
        }
    });
    browser.on('tabSelected',t=>{
        releaseStream(false);
        resumeAtSecond=0;
        if(!clusterPin)clusterVideo.stop();
        resetVideoPressure();resetResize();
        currentURL=t.url;title=t.title;landing=!t.url&&!t.popup;frame=null;page=null;finger=null;
        canBack=false;canForward=false;editable=false;loading=!!t.loading;resized='';
        keyboard=null;draft='';panel=null;reading=false;webMode=landing?false:'scroll';activity();
        if(landing){listTab='quick';listOffset=0;}
        if(ctx.display)ctx.display.focusKey=landing?'tgt:urlbar':null;
    });
    browser.on('blocked',reason=>{
        releaseStream(false);
        store.flushHistory();
        if(reason==='Browser-Dienst getrennt')serviceReady=false;
        lastWebDraw=lastMenuKey=null;releaseImage(IMAGE);
        setPhoneDisplay(false);
        returnToMaps();resetVideoPressure();resetResize();
        frame=null;media={fullscreen:false,playing:false,audible:false};editable=false;password=false;inputType='';keyboard=null;draft='';findBar=false;webMode=false;loading=false;resized='';
        if(reason==='Native movie')return;
        if(movie)closeMovie(reason);else if(!movieClosing)syncVehicleAudio(false).catch(()=>{});
        if(!closing&&!landing&&gate.check().allowed&&reason!=='Start')note(reason);
    });
    browser.on('movieEnded',value=>{
        if(!movie||!value||value.token!==movie.surface.token)return;
        if(movie.playing||value.error)closeMovie(value.error);
    });
    browser.on('media',state=>{
        const changed=!!state.fullscreen!==!!media.fullscreen;media=state;
        if(movie||movieClosing)return;
        if(watchVideo()&&!state.issue&&!state.adPlaying&&state.playing&&Number.isFinite(state.duration)&&
            state.duration>0&&Number.isFinite(state.currentTime)&&state.currentTime>0&&state.currentTime<state.duration)
            resumeAtSecond=Math.floor(state.currentTime);
        syncAudio();
        if(changed){
            browser.cancelController();
            reading=false;keyboard=null;panel=null;webMode=false;mediaIndex=1;mediaUntil=Date.now()+5000;
            findBar=!state.fullscreen&&!!findState.active;
            if(state.fullscreen)landing=false;
            webMode=landing?false:'scroll';
            if(ctx.display)ctx.display.focusKey=null;
        }
    });
    browser.on('fault',e=>{loading=false;note(e.message);log.warn(e.message);});
    function setPrivacyState(state){privacyState=state;storageIssue=state&&state.storage&&state.storage.state==='failed'?'Website-Daten sind nicht vollstaendig gespeichert. Datenschutz & Logins oeffnen.':'';if(storageIssue)note(storageIssue);return state;}
    browser.on('privacy',setPrivacyState);
    browser.on('find',value=>{findState=value||{active:false,query:'',found:false};findBar=!media.fullscreen&&!!findState.active;});
    browser.on('findOpen',()=>openFind());
    browser.on('navigation',url=>{
        releaseStream(false);
        resumeAtSecond=0;
        if(onSource())returnToMaps();
        else if(!clusterPin&&!preview)clusterVideo.stop();
        resetVideoPressure();failedSize='';resizeRetry=resizeFailures=0;currentURL=url;landing=false;store.visit(url,'');
        if(!keyboard&&!panel&&!nativePrompt()&&!findBar){
            webMode='scroll';editable=false;
            if(ctx.display)ctx.display.focusKey=null;
        }
    });
    browser.on('location',url=>{currentURL=url;store.visit(url,'');});
    browser.on('loading',value=>{loading=value;});
    browser.on('navigationState',s=>{
        canBack=s.canBack;canForward=s.canForward;currentURL=s.url;title=s.title||'';
        if(s.url)landing=false;
        store.visit(s.url,title,false);
    });
    browser.on('input',info=>{
        editable=!!info.editable;password=!!info.password;inputType=info.type||'';multiline=!!info.multiline;
        if(info.adjusting)note('Drehen: Wert ändern. Drücken: fertig. Links: Browserleiste.');
        if(!phoneDisplay&&editable&&!info.controllerFocus&&webMode&&!keyboard&&!panel&&!landing)openText();
    });
    let diagnostic='';browser.on('diagnostic',s=>{if(s!==diagnostic){diagnostic=s;log.warn(s.slice(0,400));}});
    for(const id of ['BTN_OPEN','BTN_BACK','BTN_STOP'])ctx.hideButton(id);
    ui.onClick('BTN_OPEN',()=>safe(home));ui.onClick('BTN_BACK',()=>safe(()=>media.fullscreen?browser.mediaAction('exit'):browser.child?browser.back(onSource()):home()));ui.onClick('BTN_STOP',()=>safe(closeApp));
    const webActions={
        toolbar:()=>{browser.cancelController();safe(()=>browser.leavePage());webMode=false;reading=false;if(ctx.display)ctx.display.focusKey=activeTab?'tgt:tab-'+activeTab:'tgt:urlbar';activity();},
        keyboard:()=>webMode==='select'?scrollMode():selectMode(),
        scroll:d=>{if(webMode==='select')scrollMode();activity();safe(()=>browser.scroll(d));},
        press:()=>{activity();if(webMode==='select')safe(()=>browser.pressPage());else selectMode();},
        focus:d=>{
            activity();
            if(webMode==='select')safe(()=>browser.focusPage(d));
            else safe(()=>browser.scroll(Math.max(-1000,Math.min(1000,d*72))));
        }
    };
    function scrollMode(){
        webMode='scroll';activity();
        safe(()=>browser.leavePage());
        note('Drehen zum Scrollen. Drücken zum Auswählen. Links zur Leiste.');
    }
    function selectMode(){
        webMode='select';activity();
        note('Drehen zum Auswählen. Drücken zum Öffnen. Rechts zum Scrollen.');
        safe(()=>browser.selectVisible());
    }
    const showMedia=()=>{mediaUntil=Date.now()+5000;activity();};
    const mediaActions={
        toolbar:()=>{showMedia();safe(()=>browser.mediaAction('back'));},
        keyboard:()=>{showMedia();safe(()=>browser.mediaAction('forward'));},
        scroll:showMedia,
        focus:d=>{showMedia();mediaIndex=(mediaIndex+d%videoActions.length+videoActions.length)%videoActions.length;},
        press:()=>{showMedia();safe(()=>browser.mediaAction(videoActions[mediaIndex]));}
    };
    const siteMediaActions={
        toolbar:()=>media.fullscreen?safe(()=>browser.mediaAction('exit')):webActions.toolbar(),
        keyboard:()=>safe(()=>browser.key('ArrowRight')),
        scroll:()=>{showMedia();return safe(()=>browser.mediaAction('reveal'));},
        focus:d=>safe(()=>browser.focusMedia(d)),
        press:()=>safe(()=>browser.pressMedia())
    };
    function focusUI(delta){
        const display=ctx.display,targets=display&&display.pageTargets||[];if(!targets.length)return;
        const index=targets.findIndex(t=>'tgt:'+t.key===display.focusKey);
        const next=index<0?(delta<0?targets.length-1:0):(index+delta%targets.length+targets.length)%targets.length;
        display.focusKey='tgt:'+targets[next].key;activity();if(display._repaint)display._repaint();
    }
    function tiltUI(direction){
        const display=ctx.display;if(!display)return;
        const target=display._toward&&display._toward(direction,0);
        if(target&&display._focus)display._focus(target);else focusUI(direction==='W'||direction==='N'?-1:1);
        activity();if(display._repaint)display._repaint();
    }
    const uiActions={
        focus:focusUI,toolbar:()=>tiltUI('W'),keyboard:()=>tiltUI('E'),
        scroll:d=>{
            if(d>0&&page&&frame&&pictureAllowed()&&!landing&&!keyboard&&!panel&&!findBar&&!nativePrompt())enterPage();
            else tiltUI(d<0?'N':'S');
        },
        press:()=>{const display=ctx.display,target=display&&(display.pageTargets||[]).find(t=>'tgt:'+t.key===display.focusKey);if(target)safe(()=>target.run());}
    };
    const fullscreenWebActions=Object.assign({},webActions,{
        toolbar:()=>safe(()=>browser.mediaAction('exit')),
        focus:d=>safe(()=>browser.focusPage(d)),press:()=>safe(()=>browser.pressPage()),keyboard:openText
    });
    function actions(){
        if(phoneDisplay||movie||!pictureAllowed()||nativePrompt()||keyboard||panel||findBar&&!webMode)return uiActions;
        if(media.fullscreen)return media.playerMode?(media.hasSiteControls?siteMediaActions:mediaActions):fullscreenWebActions;
        if(!webMode||landing||!browser.child)return uiActions;
        return webActions;
    }
    const controller=new Controller({focus:d=>actions().focus(d),toolbar:()=>actions().toolbar(),keyboard:()=>actions().keyboard(),scroll:d=>actions().scroll(d),press:()=>actions().press()});
    ui.onVisible(visible);if(ui.onFocus)ui.onFocus(visible);visible();
    let finger=null;
    const cssViewport=()=>browser.viewport||frame;
    const pagePoint=(x,y)=>{const view=cssViewport();return {x:(x-page.x)*view.width/page.w,y:(y-page.y)*view.height/page.h};};
    if(ctx.display){
        const touch=ctx.display._touch.bind(ctx.display);
        ctx.display._touch=function(phase,x,y){
            const target=(this.pageTargets||[]).some(t=>!t.controllerOnly&&x>=t.x&&x<t.x+t.w&&y>=t.y&&y<t.y+t.h);
            if(phase===1&&!target&&pictureAllowed()&&page&&!nativePrompt()&&!panel&&!landing&&frame&&x>=page.x&&x<page.x+page.w&&y>=page.y&&y<page.y+page.h){
                if(media.fullscreen)showMedia();
                const view=cssViewport();finger={x,y,lastX:x,lastY:y,drag:false,tab:activeTab,url:currentURL,width:view.width,height:view.height};enterPage();return;
            }
            if(finger){
                const view=cssViewport();if(!pictureAllowed()||!page||!view||!frame||nativePrompt()||finger.tab!==activeTab||finger.url!==currentURL||finger.width!==view.width||finger.height!==view.height){finger=null;return;}
                if(phase===2){if(Math.abs(y-finger.y)>12||Math.abs(x-finger.x)>12)finger.drag=true;if(finger.drag){const options=Object.assign(pagePoint(finger.x,finger.y),{deltaX:(finger.lastX-x)*view.width/page.w}),delta=(finger.lastY-y)*view.height/page.h;safe(()=>browser.scroll(delta,options));}finger.lastY=y;finger.lastX=x;}
                if(phase===3){const f=finger;finger=null;if(!f.drag){const point=pagePoint(x,y);safe(()=>browser.tap(point.x,point.y));}}
                return;
            }
            return touch(phase,x,y);
        };
    }
    ctx.onTap((x,y)=>{if(pictureAllowed()&&!nativePrompt()&&!keyboard&&!panel&&!landing&&page&&frame&&x>=page.x&&x<page.x+page.w&&y>=page.y&&y<page.y+page.h){enterPage();const point=pagePoint(x,y);safe(()=>browser.tap(point.x,point.y));}});
    ctx.onScroll(d=>{activity();if(phoneDisplay||nativePrompt()||keyboard||movie||media.fullscreen)return true;if(panel==='library'||(!panel&&landing)){listOffset=Math.max(0,listOffset+(d>0?1:-1));return true;}if(pictureAllowed()&&browser.child&&!panel&&!landing){safe(()=>browser.scroll(d));return true;}return false;});
    function refreshWifi(){
        if(wifiStatusWork)return wifiStatusWork;
        wifiPoll=Date.now();
        const revision=wifiRevision;
        wifiStatusWork=browser.wifiStatus().then(result=>{
            if(revision!==wifiRevision)return;
            wifiState=result;
            if(!wifiSSID&&wifiState.ssid)wifiSSID=wifiState.ssid;
        },error=>{
            if(revision===wifiRevision)wifiState={supported:false,error:error.message};
        }).then(()=>{wifiStatusWork=null;});
        return wifiStatusWork;
    }
    async function openNetwork(){panel='network';keyboard=null;draft='';webMode=false;reading=false;wifiInternet=null;activity();await refreshWifi();}
    async function connectWifi(reconnect){
        if(wifiBusy)return;
        wifiRevision++;wifiBusy=true;wifiInternet=null;
        try{wifiState=await(reconnect?browser.wifiReconnect():browser.wifiConnect(wifiSSID,wifiPassword));wifiPassword='';note('WLAN-Verbindung wird aufgebaut');}
        finally{wifiBusy=false;}
    }
    async function scanWifi(){
        panel='wifi-list';keyboard=null;webMode=false;wifiScanning=true;wifiScanError='';wifiOffset=0;activity();
        try{const result=await browser.wifiScan();wifiNetworks=result.networks||[];if(result.message)wifiScanError=result.message;}
        catch(e){wifiScanError=e.message;wifiNetworks=[];}
        finally{wifiScanning=false;}
    }
    async function selectTab(id){webMode=false;if(id===activeTab){panel=null;keyboard=null;return;}await browser.selectTab(id);}
    async function closeTab(id){
        // A tabSelected event may already have focused the replacement page
        // by the time the close request resolves.
        await browser.closeTab(id);
    }
    function enterPage(){
        if(webMode!=='scroll'&&browser.child)scrollMode();
        activity();if(ctx.display)ctx.display.focusKey=null;
    }
    async function newTab(){await browser.newTab('');if(ctx.display)ctx.display.focusKey='tgt:urlbar';}
    let mediaBack='settings',remoteBack='settings';
    function backFromPanel(destination,key){
        panel=destination;
        if(ctx.display)ctx.display.focusKey='tgt:'+(destination==='settings'?key+'-settings':'home-'+(key==='streaming'?'media':'remote'));
        activity();
    }
    async function openStreaming(shortcut){
        mediaBack=shortcut?panel:'settings';
        rendererSnapshot=ctx.display&&ctx.display.gpuStats;
        if(ctx.display)ctx.display.focusKey='tgt:stream-0';
        panel='streaming';keyboard=null;webMode=false;reading=false;activity();
        mediaCaps=null;
        mediaCaps=await browser.request('mediaCapabilities');
    }
    async function testPlayerFile(){
        if(audioBusy||audioWanted||movie||!gate.check().allowed)return;
        audioBusy='file';
        try{
            await id8Player().testFile();
            note('BMW-Dateitest beendet. War der Ton hörbar?');
        }catch(e){
            if(e.message!=='audio-not-visible')note(audioError(e));
        }finally{audioBusy=false;syncAudio();}
    }
    async function testAudio(){
        if(audioBusy)return;audioBusy=true;
        try{
            try{await syncVehicleAudio(true);}catch(e){throw new Error(audioError(e));}
            const before=await browser.request('audioStatus');
            await browser.request('audioTest');
            const after=await browser.request('audioStatus');
            if(mediaCaps){mediaCaps.audio=after;mediaCaps.audio.vehicle=vehicleAudioStatus;}
            if(after.pcmActive===false)note('Testton hat die Audio-Bridge nicht erreicht.');
            else if(after.pcmActive===true&&before.pcmActive===false)note('Testton an der Audio-Bridge erkannt. Lautsprecher prüfen.');
            else note('Testton erzeugt. Hörbare Ausgabe am Gerät prüfen.');
        }
        finally{audioBusy=false;syncAudio();}
    }
    // Phone remote control: show a QR code with a one-time link.
    async function openRemote(fresh,shortcut){
        if(remoteBusy)return;
        remoteRevision++;
        if(!fresh)remoteBack=shortcut?panel:'settings';
        if(ctx.display)ctx.display.focusKey='tgt:remote-back';
        panel='remote';keyboard=null;webMode=false;reading=false;remoteBusy=true;activity();
        try{
            const status=await browser.request('remoteStatus');
            remoteState=status.active&&!fresh?status:await browser.request('remoteStart');
            showQR(remoteState.url);
        }catch(e){remoteState={active:false,error:e.message};}
        finally{remoteBusy=false;}
    }
    function showQR(url){
        if(!url||url===remoteQR)return;
        const code=QR.encode(url),scale=Math.max(4,Math.floor(300/(code.size+8))),img=QR.toRGBA(code,scale,[12,17,24],[255,255,255]);
        setImage(QR_IMAGE,img.width,img.height,img.rgba);remoteQR=url;
    }
    async function stopRemote(){
        if(remoteBusy)return;
        remoteRevision++;remoteBusy=true;
        try{
            remoteState=await browser.request('remoteStop');remoteQR='';
            if(panel==='remote')backFromPanel(remoteBack,'remote');
        }finally{remoteBusy=false;}
    }
    function refreshRemote(){
        if(remoteStatusWork)return remoteStatusWork;
        remotePoll=Date.now();
        const revision=remoteRevision;
        remoteStatusWork=browser.request('remoteStatus').then(status=>{
            if(panel==='remote'&&revision===remoteRevision){remoteState=status;showQR(status.url);}
        }).then(()=>{remoteStatusWork=null;},error=>{remoteStatusWork=null;throw error;});
        return remoteStatusWork;
    }
    function drawRemote(c,bottom){
        c.text('Mit Handy steuern',64,114,36,C.text);
        const s=remoteState||{};
        if(remoteBusy){c.text('Verbindung wird vorbereitet ...',65,170,22,C.muted);}
        else if(!s.active){
            c.text(s.error||'Die Handy-Steuerung ist ausgeschaltet.',65,170,22,C.warning);
            c.text('Handy und BMW müssen im selben WLAN sein, z. B. über den Hotspot des Handys.',65,206,19,C.muted);
            button(c,64,240,320,44,'Erneut versuchen',()=>openRemote(true),'remote-retry',{primary:true});
        }else if(preview){
            c.text('Tab-Vorschau im Kombi · Nur in P',64,178,28,C.text);
            if(preview.ready){
                c.text(clusterReasonText(clusterVideo.status().reason),64,240,24,C.accent);
            }else if(preview.key){
                c.text('Auf dem Computer im selben privaten WLAN starten',64,226,21,C.muted);
                c.text('node dev/tab-preview.js '+s.address,64,270,25,C.text,{literal:true});
                c.text(preview.key.match(/.{4}/g).join('  '),64,330,34,C.accent,{literal:true});
                c.text('Code zwei Minuten gültig. Nur den gewünschten Tab teilen.',64,370,19,C.muted);
            }
            button(c,64,bottom-60,328,42,'Vorschau beenden',endPreview,'remote-preview-stop',{primary:true});
        }else{
            const side=300,x=64,y=140;
            c.roundRect(x-8,y-8,side+16,side+16,12,'#ffffff');
            if(remoteQR)c.image(QR_IMAGE,x,y,side,side);
            const tx=420;
            c.text(s.phoneConnected?'Handy ist verbunden':'Mit der Handy-Kamera scannen',tx,170,26,s.phoneConnected?C.success:C.text);
            c.text('1. Kamera-App öffnen und den Code scannen.',tx,214,20,C.muted);
            c.text('2. Am Handy Links senden, Text und Passwörter eingeben,',tx,246,20,C.muted);
            c.text('    im Live-Bild tippen und scrollen.',tx,274,20,C.muted);
            c.text('Funktioniert im WLAN des Fahrzeugs bzw. im Handy-Hotspot.',tx,314,18,C.muted);
            c.text(String(s.url||'').replace(/^http:\/\//,''),tx,352,18,C.accent,{literal:true});
            c.text('Endet nach 30 Minuten ohne Nutzung. Ein neuer Code macht den alten ungültig.',tx,386,17,C.muted);
            button(c,tx,bottom-60,280,42,'Neuer Code',()=>openRemote(true),'remote-new');
            button(c,tx+296,bottom-60,300,42,'Verbindung beenden',stopRemote,'remote-stop');
            button(c,tx+610,bottom-60,242,42,'PC-Tab · Nur in P',startPreview,'remote-preview',{enabled:!!previewAllowed()&&!clusterVideo.retiring,size:18});
        }
        button(c,1288,bottom-60,246,42,'Zurueck',()=>{endPreview();backFromPanel(remoteBack,'remote');},'remote-back');
    }
    async function openPrivacy(){panel='privacy';keyboard=null;webMode=false;reading=false;privacyBusy=true;activity();try{setPrivacyState(await browser.request('privacyStatus'));}finally{privacyBusy=false;}}
    async function changePrivacy(name){privacyBusy=true;try{const prefs={};prefs[name]=!privacyState[name];setPrivacyState(await browser.request('privacyConfigure',{prefs}));}finally{privacyBusy=false;}}
    async function openPasswords(){panel='passwords';loginOffset=0;logins=await browser.request('vaultList');}
    function openFind(){
        if(!browser.child||nativePrompt())return;
        browser.cancelController();panel=null;keyboard='browser-find';draft=findState.query||'';replaceDraft=true;keyMode='abc';upper=false;webMode=false;reading=false;findBar=true;activity();if(ctx.display)ctx.display.focusKey='tgt:key-0-0';
    }
    function drawFind(c,top){
        c.roundRect(800,top+8,784,58,8,C.panel);
        c.text(fit(c,findState.query,21,302),816,top+43,21,C.text,{literal:true});
        c.text(findState.found?'Treffer':'Kein Treffer',1130,top+43,17,C.muted);
        button(c,1250,top+16,64,40,'<',()=>browser.request('findText',{query:findState.query,options:{backwards:true,caseSensitive:!!findState.caseSensitive}}),'find-prev');
        button(c,1322,top+16,64,40,'>',()=>browser.request('findText',{query:findState.query,options:{caseSensitive:!!findState.caseSensitive}}),'find-next');
        button(c,1394,top+16,100,40,'Text',openFind,'find-edit');
        button(c,1502,top+16,66,40,'X',()=>browser.request('clearFind'),'find-close');
    }
    function confirmPrivacy(label,run,back){privacyConfirmation={label,run,back:back||'privacy'};panel='privacy-confirm';}
    function button(c,x,y,w,h,label,fn,key,options){
        const o=options||{},enabled=o.enabled!==false;
        const text=o.literal?String(label):ascii(label),size=o.size||20;
        if(!o.flat){
            if(enabled)c.card(x,y,w,h,5,o.primary?surfaces.primary:surfaces.key);
            else c.roundRect(x,y,w,h,5,C.panel);
        }
        const left=o.icon?28:0;
        if(o.icon)icon(c,o.icon,x+26,y+h/2,enabled?C.accent:C.disabled);
        c.text(fit(c,text,size,w-14-left),x+(w+left)/2,y+h/2+size*0.35,size,enabled?C.text:C.disabled,{align:'center',literal:true});
        if(enabled)c.target(x,y,w,h,()=>{browser.cancelController();activity();return safe(fn);},key);
        tipLabels[key]=o.tip||label;
    }
    function globe(c,x,y){
        c.arc(x,y,19,21,0,360,C.text);
        c.line(x-19,y,x+19,y,1.6,C.text);
        const meridian=[];
        for(let i=0;i<=24;i++){
            const a=i*Math.PI/12;
            meridian.push([x+Math.sin(a)*9,y-Math.cos(a)*20]);
        }
        c.polyline(meridian,1.6,C.text);
        c.polyline([[x-25,y+15],[x-14,y+6],[x+1,y-3],[x+15,y-9],[x+25,y-11]],3,C.accent);
        c.circle(x+24,y-11,4,C.accent);
    }
    function tool(c,x,name,fn,key,enabled,selected){
        const y=(BAR-TOOL)/2;
        if(enabled!==false)c.roundRect(x,y,TOOL,TOOL,6,selected?C.selected:C.panel);
        icon(c,name,x+TOOL/2,BAR/2,enabled===false?C.disabled:selected?C.accent:C.text);
        if(enabled!==false)c.target(x,y,TOOL,TOOL,()=>{browser.cancelController();activity();return safe(fn);},key);
        tipLabels[key]=({back:'Zurueck',forward:'Vorwaerts',home:'Startseite',reload:'Neu laden',stop:'Laden abbrechen',star:'Lesezeichen',history:'Verlauf und Lesezeichen',keyboard:'Tastatur',settings:'Einstellungen',expand:'Lesemodus',close:'Browser schliessen'})[name]||name;
    }
    // Video frames often change while the address and tabs stay identical.
    // Keep only the last fitted label per slot, never a growing URL history.
    const barLabels=[];
    function barText(c,slot,value,size,width,tail){
        const previous=barLabels[slot];
        if(previous&&previous.value===value&&previous.width===width&&previous.tail===tail&&previous.scale===c.textScale)return previous.text;
        const text=fit(c,value,size,width,tail);
        barLabels[slot]={value,width,tail,text,scale:c.textScale};
        return text;
    }
    function toolbar(c){
        const R=W-1600;       // (how much wider than the original layout)
        c.fillRect(0,0,W,BAR,C.bar);c.fillRect(0,BAR-1,W,1,C.line);
        tool(c,8,'back',()=>browser.back(onSource()),'back',!!browser.child&&canBack);
        tool(c,64,'forward',()=>browser.forward(onSource()),'forward',!!browser.child&&canForward);
        tool(c,120,'home',home,'home',true);
        tool(c,176,loading?'stop':'reload',()=>loading?browser.stopLoading():browser.child?browser.reload():home(),'reload',true);
        const editing=keyboard==='url'||keyboard==='homepage',label=editing?draft:currentURL;
        const addressX=238,addressW=1000+R,y=(BAR-TOOL)/2;
        c.roundRect(addressX,y,addressW,TOOL,6,editing?C.selected:C.field);
        if(editing)c.fillRect(addressX+4,y+TOOL-3,addressW-8,2,C.accent);
        if(!label)icon(c,'search',addressX+23,BAR/2,C.muted);
        const address=label?barText(c,0,label,22,addressW-36,editing):ascii('Adresse oder Suchbegriff');
        c.text(address,addressX+(label?18:46),BAR/2+8,22,label?C.text:C.muted,{literal:true});
        c.target(addressX,y,addressW,TOOL,()=>editURL('url'),'urlbar');tipLabels.urlbar='Adresse bearbeiten';
        if(loading)c.fillRect(addressX+4,y+TOOL-3,140+(Date.now()/14%(addressW-148)),2,C.accent);
        tool(c,1248+R,'star',()=>{if(store.toggleBookmark(currentURL,title))note(store.bookmarked(currentURL)?'Lesezeichen gespeichert':'Lesezeichen entfernt');},'bookmark',!!currentURL,store.bookmarked(currentURL));
        tool(c,1304+R,'history',()=>{panel=panel==='library'?null:'library';keyboard=null;webMode=false;listOffset=0;if(ctx.display)ctx.display.focusKey='tgt:'+(panel?'list-'+listTab:'library');},'library',true,panel==='library');
        if(editable||keyboard==='text')tool(c,1360+R,'keyboard',()=>keyboard?dismissKeyboard():openText(),'text-keyboard',true,!!keyboard);
        else tool(c,1360+R,'cursor',enterPage,'page-control',!!frame&&!landing);
        tipLabels['page-control']='Webseite steuern';
        tool(c,1416+R,'settings',()=>{panel=panel==='settings'?null:'settings';keyboard=null;webMode=false;},'settings',true,panel==='settings');
        tool(c,1472+R,'expand',()=>{enterPage();reading=true;panel=null;keyboard=null;},'reading',!!frame);
        tool(c,1536+R,'close',closeApp,'close',true);
    }
    function videoShortcut(c,x,y,fullscreen){
        const sizes=fullscreen?x+234:x-258;
        for(let i=0;i<3;i++){
            const percent=50+i*25;
            button(c,sizes+i*86,y,80,46,percent===100?'Auto':percent+'%',()=>{
                if(store.set('clusterSize',percent))clusterVideo.setSize(percent);
                showMedia();
            },'cluster-size-'+percent,{primary:clusterVideo.size===percent,size:18,tip:'Kombi-Größe'});
        }
        if(clusterVideo.layer&&clusterVideo.canZoom){
            button(c,fullscreen?sizes+258:sizes-142,y,136,46,'Zoom '+clusterVideo.zoom+'%',()=>{
                clusterVideo.cycleZoom();showMedia();
            },'cluster-zoom',{size:18,primary:clusterVideo.zoom>100,literal:true});
        }
        const active=clusterPin||clusterSource!=='maps'&&(media.fullscreen||playbackIssues[media.issue]);
        const label=clusterStarting?'Verbinde …':active?'Zurück zur Karte':'Video ins Kombi';
        button(c,x,y,226,46,label,quickCluster,'quick-cluster',{primary:true,enabled:!clusterStarting});
    }
    function tabstrip(c,shortcut){
        c.fillRect(0,BAR,W,TABS,C.bar);c.fillRect(0,BAR+TABS-1,W,1,C.line);
        if(shortcut)videoShortcut(c,W-234,BAR+2);
        const reserved=shortcut?492+(clusterVideo.layer&&clusterVideo.canZoom?142:0):0;
        const width=Math.min(360,Math.floor((W-78-reserved)/Math.max(1,tabs.length)));
        tabs.forEach((t,i)=>{
            const x=8+i*width,w=width-6,selected=t.id===activeTab;
            if(selected){
                c.fillRect(x,BAR+1,w,TABS-2,C.field);
                c.fillRect(x,BAR+TABS-3,w,3,C.accent);
            }else c.fillRect(x+w,BAR+8,1,TABS-16,C.line);
            const name=(t.loading?'... ':'')+(t.title||displayURL(t.url)||ascii('Neuer Tab'));
            c.text(barText(c,i+1,name,20,w-68),x+16,BAR+32,20,selected?C.text:C.muted,{literal:true});
            c.target(x,BAR+2,w-48,TABS-4,()=>safe(()=>selectTab(t.id)),'tab-'+t.id);
            icon(c,'close',x+w-24,BAR+TABS/2,C.muted);
            c.target(x+w-48,BAR+2,48,TABS-4,()=>safe(()=>closeTab(t.id)),'tab-close-'+t.id);
        });
        barLabels.length=tabs.length+1;
        const x=8+tabs.length*width;
        if(tabs.length>=8)return;
        c.text('+',x+30,BAR+34,30,C.text,{align:'center'});
        c.target(x,BAR+2,60,TABS-4,()=>safe(newTab),'tab-new');
        tipLabels['tab-new']='Neuer Tab';
    }
    // Secondary screens use the original 1600px grid. Center them on the
    // wider screen, with the keyboard always docked to the physical right.
    function belowTabs(c,fn,dockRight){
        const dx=dockRight||keyboard?0:Math.floor((W-1600)/2);
        const methods=['text','fillRect','card','roundRect','target','image'],originals={};
        methods.forEach(name=>{
            originals[name]=c[name];
            c[name]=function(){
                const args=Array.prototype.slice.call(arguments),i=name==='text'||name==='image'?1:0;
                args[i]+=dx;args[i+1]+=TABS;
                return originals[name].apply(c,args);
            };
        });
        try{fn();}finally{methods.forEach(name=>{c[name]=originals[name];});}
    }
    function drawVideoControls(c,bottom){
        if(Date.now()>mediaUntil&&!media.paused)return;
        const x=(W-1040)/2;
        c.roundRect(x,bottom-128,1040,114,6,C.panel);
        const labels=['-10 s',media.paused?'Wiedergabe':'Pause','+10 s',media.muted?'Ton ein':'Stumm','Vollbild verlassen'];
        labels.forEach((label,i)=>button(c,x+16+i*204,bottom-106,192,52,label,()=>{showMedia();return browser.mediaAction(videoActions[i]);},'video-'+videoActions[i],{primary:i===mediaIndex,size:20}));
        const time=s=>Number.isFinite(s)&&s>=0?Math.floor(s/60)+':'+('0'+Math.floor(s%60)).slice(-2):'--:--';
        const elapsed=Number.isFinite(media.currentTime)?Math.max(0,media.currentTime):0;
        if(Number.isFinite(media.duration)&&media.duration>0){
            c.fillRect(x+16,bottom-119,1008,4,C.line);
            c.fillRect(x+16,bottom-119,1008*Math.min(1,elapsed/media.duration),4,C.accent);
        }
        c.text(time(elapsed)+' / '+time(media.duration),x+20,bottom-26,18,C.text);
        c.text('Drehen: wählen | Drücken: ausführen | Neigen links/rechts: 10 s',x+1024,bottom-26,17,C.muted,{align:'right'});
    }
    // Quick access: the owner's pinned pages first, then the built-in ones while there is room (six tiles)
    const QUICK_DEFAULTS=[['Wikipedia','https://www.wikipedia.org/'],['DuckDuckGo','https://duckduckgo.com/'],['YouTube','https://www.youtube.com/'],['Invidious','https://yt.chocolatemoo53.com/'],['PeerTube','https://sepiasearch.org/'],['Internet Archive','https://archive.org/details/movies']];
    function quickRows(){
        const pins=store.data.quick||[];
        return pins.concat(QUICK_DEFAULTS.filter(d=>!pins.some(i=>i.url===d[1])).map(d=>({title:d[0],url:d[1],builtin:true}))).slice(0,6);
    }
    function pin(item){
        const r=store.toggleQuick(item.url,item.title);
        if(r==='failed')return; // Store's error callback already showed the failure.
        note(r==='pinned'?'Im Schnellzugriff':r==='removed'?'Aus dem Schnellzugriff entfernt':r==='full'?'Schnellzugriff ist voll (6). Erst eine Seite loesen.':'Diese Seite kann nicht angeheftet werden');
    }
    function rowsForList(){
        if(listTab==='quick')return quickRows();
        if(listTab==='bookmarks')return store.data.bookmarks;
        if(listTab==='history')return store.data.history;
        return store.frequent();
    }
    // Keep the launcher local. Loading icons from the sites would disclose
    // history and delay the first paint on slow hotspots.
    function shortcutIcon(c,item,x,y,host){
        const name=item.builtin?item.title:'';
        const triangle=(dx,dy,w,h,color)=>c.fill([[x+dx,y+dy],[x+dx+w,y+dy+h/2],[x+dx,y+dy+h]],color);
        if(name==='YouTube'){
            c.roundRect(x-29,y-20,58,40,9,'#d82929');triangle(-6,-10,17,20,C.text);
        }else if(name==='PeerTube'){
            triangle(-16,-24,20,24,'#ffc072');triangle(-16,0,20,24,'#e46936');triangle(4,-12,19,24,'#a2acb7');
        }else if(name==='Internet Archive'){
            c.fill([[x-25,y-10],[x,y-23],[x+25,y-10]],C.text);
            for(let i=-2;i<=2;i++)c.fillRect(x+9*i-2,y-6,4,20,C.text);
            c.fillRect(x-23,y+17,46,4,C.text);
        }else if(name==='DuckDuckGo'){
            c.circle(x,y,25,'#cd522e');
            c.arc(x-3,y-3,9,12,0,360,C.text);c.line(x+5,y+5,x+14,y+14,3,C.text);
        }else if(name==='Invidious'){
            c.arc(x,y,21,24,0,360,'#99bedb');triangle(-7,-12,20,24,'#99bedb');
        }else{
            const wiki=name==='Wikipedia';
            c.circle(x,y,25,wiki?'#e2e6eb':'#303741');
            c.text(wiki?'W':(host[0]||'?').toUpperCase(),x,y+11,32,wiki?C.bg:C.text,{literal:true,font:'bold',align:'center'});
        }
    }
    // A route QR is an ordinary provider URL, never a remote-control token.
    let area='',destination='',mapBack=null,routeQR='',provider='waze';
    function clearRoute(){
        area=destination=routeQR='';
        releaseImage(ROUTE_IMAGE);
    }
    function editMap(field){
        editURL(field);draft=field==='area'?area:destination;
    }
    function openMaps(){
        mapBack=panel;panel='maps';keyboard=null;webMode=false;reading=false;activity();
        if(ctx.display)ctx.display.focusKey='tgt:map-area';
    }
    function openMap(url){
        panel=null;clearRoute();
        return navigate(url);
    }
    function drawMaps(c,bottom){
        const links=mapLinks(area,destination);
        const text=(en,de)=>locale.language.toLowerCase().startsWith('de')?de:en;
        const field=(key,value,empty,y,enabled)=>{
            const v=keyboard===key?draft:value;
            const title=key==='area'?text('Area','Gebiet'):text('Destination','Ziel');
            button(c,64,y,828,54,v?title+'   ·   '+v:empty,()=>editMap(key),'map-'+key,{enabled,literal:true,primary:keyboard===key});
        };
        c.text(text('Maps & traffic','Karten & Verkehr'),64,112,32,C.text);
        field('area',area,text('Choose area · City, country or latitude, longitude','Gebiet · Stadt, Land oder Breitengrad, Längengrad'),132,true);
        field('destination',destination,text('Destination in this area (optional)','Ziel in diesem Gebiet (optional)'),196,!!links);
        button(c,64,264,405,50,'Waze Live Map',()=>openMap(links.wazeMap),'map-waze',{enabled:!!links});
        button(c,487,264,405,50,'Google Maps',()=>openMap(links.googleMap),'map-google',{enabled:!!links});
        c.text(text('Start a route on your phone','Route auf dem Handy starten'),64,351,22,C.accent);
        for(const [key,label,x] of [['waze','Waze',64],['google','Google Maps',487]]){
            button(c,x,364,405,50,label,()=>{provider=key;},'route-'+key,{enabled:!!links,primary:provider===key});
        }
        if(!keyboard){
            const link=links&&links[provider];
            if(link&&link.length<=213){
                if(routeQR!==link){
                    const code=QR.encode(link),img=QR.toRGBA(code,5,[12,17,24],[255,255,255]);
                    setImage(ROUTE_IMAGE,img.width,img.height,img.rgba);routeQR=link;
                }
                c.roundRect(946,134,260,260,8,'#ffffff');
                c.image(ROUTE_IMAGE,952,140,248,248);
                c.text(text('Scan to open','Scannen für')+' '+(provider==='waze'?'Waze':'Google Maps'),1230,168,20,C.text);
                c.text(text('Confirm the destination','Ziel auf dem Handy'),1230,204,19,C.muted);
                c.text(text('on your phone.','bestätigen.'),1230,230,19,C.muted);
            }else{
                c.text(link?text('Shorten the address for a QR code.','Adresse für QR-Code kürzen.'):
                    text('Enter an area to see the route QR.','Gebiet für Routen-QR eingeben.'),949,170,23,C.text);
                c.text(text('No background location tracking.','Keine Ortung im Hintergrund.'),949,209,20,C.muted);
            }
            c.text(text('Waze alerts','Waze-Meldungen'),1230,289,20,C.accent);
            c.text(text('Enable Police in Waze','Polizei in Waze aktivieren,'),1230,322,18,C.muted);
            c.text(text('where available.','wenn verfügbar.'),1230,348,18,C.muted);
            button(c,936,bottom-48,270,42,text('Clear','Löschen'),clearRoute,'map-clear',{enabled:!!area});
            button(c,1224,bottom-48,310,42,'Zurueck',()=>{
                panel=mapBack;clearRoute();if(ctx.display)ctx.display.focusKey='tgt:home-maps';
            },'map-back');
        }
    }
    function drawStart(c,bottom){
        const left=40,grid=368,gap=14,w=Math.floor((W-left-grid-2*gap)/3);
        const top=196,h=Math.floor((bottom-top-76-gap)/2);
        globe(c,left+27,148);
        c.text(panel==='library'?'Deine Seiten':'Beem-Net',left+70,160,35,C.text,{font:'bold'});
        const sections=[['quick','Schnellzugriff','grid'],['frequent','Haeufig besucht','frequent'],['bookmarks','Lesezeichen','star'],['history','Verlauf','history']];
        const rowHeight=(2*h+gap-12)/4;
        sections.forEach(([key,label,symbol],i)=>{
            const y=top+i*(rowHeight+4),selected=key===listTab;
            if(selected){
                c.card(left,y,290,rowHeight,4,surfaces.selected);
                c.fillRect(left,y+2,4,rowHeight-4,C.accent);
            }else c.fillRect(left,y+rowHeight,290,1,C.line);
            icon(c,symbol,left+31,y+rowHeight/2,selected?C.accent:C.muted);
            c.text(label,left+64,y+rowHeight/2+8,23,selected?C.text:C.muted);
            c.target(left,y,290,rowHeight,()=>{listTab=key;listOffset=0;activity();},'list-'+key);
        });
        const items=rowsForList(),count=6,max=Math.max(0,items.length-count);
        listOffset=Math.min(listOffset,max);
        if(!items.length){
            c.text(listTab==='bookmarks'?'Noch keine Lesezeichen':listTab==='history'?'Dein Verlauf beginnt mit der ersten Seite':'Hier erscheinen deine haeufig besuchten Seiten',grid,287,26,C.text);
            c.text('Waehle oben die Adressleiste. Drehen waehlt, Druecken bestaetigt.',grid,330,20,C.muted);
        }
        items.slice(listOffset,listOffset+count).forEach((item,i)=>{
            const x=grid+(i%3)*(w+gap),y=top+Math.floor(i/3)*(h+gap),cy=y+h/2;
            const host=displayURL(item.url).replace(/^www\./,'').split('/')[0];
            const visitWidth=item.builtin?w:w-98;
            c.card(x,y,w,h,6,surfaces.tile);
            c.fillRect(x+5,y,w-10,1,C.line);
            shortcutIcon(c,item,x+50,cy,host);
            const address=item.builtin?host:displayURL(item.url);
            c.text(fit(c,item.title||host,25,visitWidth-104),x+94,cy-2,25,C.text,{literal:true});
            c.text(fit(c,address,18,visitWidth-104),x+94,cy+26,18,C.muted,{literal:true});
            c.target(x,y,visitWidth,h,()=>safe(()=>navigate(item.url)),'visit-'+i);
            if(!item.builtin)button(c,x+w-94,cy-23,84,46,store.pinned(item.url)?'Loesen':'Anheften',()=>pin(item),'pin-'+i,{size:17});
        });
        if(listTab==='quick')c.text('Eigene Seiten: Lesezeichen oder Verlauf oeffnen und Anheften waehlen.',grid,bottom-29,18,C.muted);
        if(items.length>count){
            c.text((listOffset+1)+' - '+(listOffset+count)+' / '+items.length,grid,bottom-28,19,C.muted,{literal:true});
            button(c,W-334,bottom-59,140,44,'Zurueck',()=>{listOffset=Math.max(0,listOffset-count);},'list-prev',{enabled:listOffset>0});
            button(c,W-180,bottom-59,140,44,'Weitere',()=>{listOffset=Math.min(max,listOffset+count);},'list-next',{enabled:listOffset<max});
        }
        button(c,W-840,126,248,54,locale.language.startsWith('de')?'Karten & Verkehr':'Maps & traffic',openMaps,'home-maps');
        button(c,W-578,126,258,54,'Medien & Streaming',()=>openStreaming(true),'home-media',{icon:'play'});
        button(c,W-306,126,266,54,'Mit Handy steuern (QR)',()=>openRemote(false,true),'home-remote',{icon:'phone'});
    }
    async function setWebsiteMode(tablet){
        if(!store.set('tablet',tablet))return;
        if(serviceReady)await syncPreferences(locale.language);
        if(currentURL)note('Zum Anwenden die Seite neu laden.');
    }
    function drawSettings(c,bottom){
        c.text('Einstellungen',64,112,34,C.text);
        const homeText=keyboard==='homepage'?draft:store.data.homepage;
        c.text('STARTSEITE',65,157,17,C.accent);
        c.text(fit(c,homeText||ascii('Schnellzugriff beim Start anzeigen'),22,764,!!keyboard),65,193,22,C.text,{literal:true});
        button(c,64,211,244,48,'Adresse bearbeiten',()=>editURL('homepage'),'home-edit');
        button(c,320,211,244,48,'Aktuelle Seite',()=>{if(store.set('homepage',currentURL))note('Startseite gespeichert');},'home-current',{enabled:!!currentURL});
        button(c,576,211,244,48,'Ohne Startseite',()=>{if(store.set('homepage',''))note('Start ohne feste Seite');},'home-empty');
        c.fillRect(64,272,756,1,C.line);
        c.text('Website-Version',65,314,23,C.text);
        button(c,420,282,178,46,'Tablet',()=>setWebsiteMode(true),'site-tablet',{primary:store.data.tablet});
        button(c,610,282,210,46,'Desktop',()=>setWebsiteMode(false),'site-desktop',{primary:!store.data.tablet});
        c.text('Seitenzoom',65,369,23,C.text);
        button(c,420,337,178,46,store.data.zoom+' %',()=>{store.set('zoom',ZOOMS[(ZOOMS.indexOf(store.data.zoom)+1)%ZOOMS.length]);resized='';},'zoom');
        button(c,610,337,210,46,store.data.sharp?'Bild: Scharf':'Bild: Schnell',()=>{store.set('sharp',!store.data.sharp);resized='';},'picture');
        c.text('Leiste beim Lesen ausblenden',65,424,23,C.text);
        button(c,610,392,210,46,store.data.autoHide?'Ein':'Aus',()=>store.set('autoHide',!store.data.autoHide),'auto-hide',{primary:store.data.autoHide});
        c.text('Falls eine App verlangt wird, Desktop wählen und die Seite neu laden.',65,462,18,C.muted);
        if(keyboard)return;
        c.fillRect(858,84,1,344,C.line);
        const action=(col,row,label,fn,key,opt)=>button(c,896+col*326,136+row*67,314,58,label,fn,key,opt);
        action(0,0,'Internet / mobiler Hotspot',openNetwork,'network-settings');
        action(1,0,'Medien & Streaming',()=>openStreaming(false),'streaming-settings');
        action(0,1,'Datenschutz & Logins',openPrivacy,'privacy-settings');
        action(1,1,'Mit Handy steuern (QR)',()=>openRemote(false),'remote-settings');
        action(0,2,store.data.blockAds?'Werbe- und Trackerblocker: Ein':'Werbe- und Trackerblocker: Aus',()=>{
            const next=!store.data.blockAds;
            if(!store.set('blockAds',next))return;
            return browser.child?syncPreferences(locale.language):null;
        },'block-ads',{primary:store.data.blockAds,size:18});
        action(1,2,'Downloads',async()=>{await chrome.refreshFiles();chrome.offset=0;panel='browser-files';keyboard=null;webMode=false;},'downloads-settings');
        action(0,3,'Auf der Seite suchen',openFind,'find-settings',{enabled:!!currentURL&&!!browser.child});
        action(1,3,'Website-Berechtigungen',async()=>{await chrome.refreshPermissions();panel='browser-permissions';keyboard=null;webMode=false;},'permissions-settings',{enabled:!!currentURL&&!!browser.child});
        button(c,896,bottom-65,314,48,admin.until?'Admin-Modus aktiv':'Admin-Modus',()=>{
            admin.clear();panel='admin';findBar=false;
            if(ctx.display)ctx.display.focusKey=admin.until?'tgt:admin-lock':'tgt:admin-digit-1';
        },'admin-settings',{primary:!!admin.until});
        button(c,1222,bottom-65,314,48,'Fertig',()=>{panel=null;webMode=false;if(ctx.display)ctx.display.focusKey='tgt:settings';activity();},'settings-done',{primary:true});
    }
    function drawAdmin(c,bottom){
        const state=parkedState(),focus=key=>{if(ctx.display)ctx.display.focusKey='tgt:'+key;};
        const active=()=>panel==='admin'&&!closing&&gate.check().allowed&&!nativePrompt();
        const pending=admin.pending;
        c.text(pending?(pending==='cluster'?'Kombi-Test starten':'Mitfahrer-Test starten'):'Admin-Modus',64,114,34,C.text);
        button(c,64,bottom-65,305,50,'Zurueck',()=>{
            admin.clear();
            if(pending){panel=testPanel(pending);testFocus(pending);}
            else {panel='settings';focus('admin-settings');}
        },'admin-back');
        if(!admin.until){
            const retry=admin.retry();
            c.text('Vierstellige Test-PIN eingeben',64,176,26,C.text);
            for(let i=0;i<4;i++){
                c.roundRect(64+104*i,202,88,68,6,C.field);
                c.text(i<admin.digits.length?'*':'-',108+104*i,249,34,C.text,{align:'center',literal:true});
            }
            const status=retry?ascii('Erneut versuchen in')+' '+retry+' s':ascii(admin.wrong?'Falsche PIN':'Nur für Tests am stehenden Fahrzeug.');
            c.text(status,64,316,22,admin.wrong?C.warning:C.muted,{literal:true});
            c.text('Nach fünf Minuten oder beim Verlassen wird wieder gesperrt.',64,357,19,C.muted);
            for(let n=0;n<=9;n++){
                const index=n===0?10:n-1;
                button(c,886+index%3*218,127+Math.floor(index/3)*78,204,66,String(n),()=>{
                    if(active()){admin.digit(String(n));if(admin.digits.length===4)focus('admin-unlock');}
                },'admin-digit-'+n,{enabled:!retry,size:26});
            }
            button(c,886,361,204,66,'Löschen',()=>{if(active())admin.erase();},'admin-erase',{enabled:!retry});
            button(c,1322,361,204,66,'Entsperren',()=>{
                const current=parkedState();
                if(!active()||pending!==admin.pending)return;
                if(!admin.unlock(current)){focus('admin-digit-1');return;}
                if(pending&&admin[pending]){panel=testPanel(pending);testFocus(pending);}
                else focus('admin-lock');
            },'admin-unlock',{enabled:!retry&&admin.digits.length===4,primary:true});
            return;
        }
        const d=park?park.diagnostics():{},eligible=admin.eligible(state);
        const reading=field=>field?field.raw+'  /  '+(field.decoded||'?'):ascii('Keine Daten');
        const row=(y,key,value)=>{
            c.text(key,64,y,20,C.muted);
            c.text(fit(c,value,21,335),462,y,21,C.text,{literal:true});
        };
        c.text('FAHRZEUGSIGNALE',64,159,17,C.accent);
        const speed=state.speed;
        row(200,'Geschwindigkeit',!d.speedLive||speed==null?ascii('Keine Daten'):speed.toFixed(2)+' km/h');
        row(239,'Alter des Geschwindigkeitswerts',!d.speedLive||state.speedAge==null?'-':(state.speedAge/1000).toFixed(1)+' s');
        row(278,'Wählhebelstellung',reading(d.stage));
        row(317,'Gangwahl im Antriebsstrang',reading(d.selection));
        row(356,'Eingelegter Gang',reading(d.engaged));
        c.fillRect(812,140,1,234,C.line);
        c.text(ascii('TESTS IM STAND')+'    /    '+admin.remaining()+' s',854,159,17,C.accent,{literal:true});
        c.text(testStatus(state),854,198,21,eligible?C.success:C.warning);
        for(const [name,label,x] of [['cluster','Kombi-Test',854],['passenger','Mitfahrer-Test',1200]]){
            button(c,x,222,332,62,(admin[name]?'[x] ':'[ ] ')+ascii(label),()=>{
                if(!active()||!admin.toggle(name,parkedState()))return;
                if(name==='cluster'&&!admin.cluster)returnToMaps();
            },'admin-'+name,{enabled:eligible,primary:admin[name],literal:true});
        }
        c.text('Bewegung oder Signalausfall beendet den Test.',854,326,19,C.muted);
        c.text('Die gespeicherte Mitfahrerfreigabe bleibt unverändert.',854,358,19,C.muted);
        button(c,854,bottom-65,332,50,ascii('Kombi: ')+ascii(clusterLabels[clusterSource]),()=>{
            if(!active()||!clusterAllowed()||!admin.until)return;
            sourceBack='admin';panel='cluster-source';focus('source-maps');
        },'admin-source',{enabled:clusterAllowed(),literal:true});
        button(c,1200,bottom-65,332,50,'Jetzt sperren',()=>{
            lockAdmin();focus('admin-digit-1');
        },'admin-lock',{primary:true});
    }
    function drawPrivacy(c,bottom){
        c.text('Datenschutz & Logins',64,114,34,C.text);
        // Cookies and site data use the device key; only the password vault
        // needs the master password.
        const enabled=!!privacyState&&privacyState.supported&&(privacyState.siteStorage||!privacyState.locked)&&!privacyBusy;
        const vaultEnabled=!!privacyState&&privacyState.supported&&!privacyState.locked&&!privacyBusy;
        c.text(privacyBusy?'Geschützter Speicher wird geprüft ...':privacyState&&privacyState.error?privacyState.error:privacyState&&privacyState.supported?privacyState.locked?'Cookies werden verschlüsselt gesichert. Passwörter: Speicher entsperren':privacyState.protection:'Geschützter Speicher in dieser Laufzeit nicht verfügbar',65,157,18,C.muted);
        if(privacyState&&privacyState.supported&&privacyState.locked&&!keyboard)button(c,1170,178,364,42,privacyState.needsSetup?'Masterpasswort einrichten':'Speicher entsperren',()=>{keyboard=privacyState.needsSetup?'vault-create':'vault-unlock';draft='';vaultSetup='';replaceDraft=false;keyMode='abc';upper=false;},'vault-unlock');
        c.text('Angemeldet bleiben',65,211,23,C.text);
        button(c,850,178,294,42,privacyState&&privacyState.rememberSessions?'Ein':'Aus',()=>changePrivacy('rememberSessions'),'remember-sessions',{enabled});
        c.text('HTTP-Cache behalten',65,268,23,C.text);
        button(c,850,235,294,42,privacyState&&privacyState.rememberCache?'Ein':'Aus',()=>changePrivacy('rememberCache'),'remember-cache',{enabled});
        c.text('Verlauf aufzeichnen',65,325,23,C.text);
        button(c,850,292,294,42,store.data.historyEnabled?'Ein':'Aus',()=>store.set('historyEnabled',!store.data.historyEnabled),'remember-history');
        button(c,64,354,390,42,'Website-Daten löschen / abmelden',()=>confirmPrivacy('Website-Daten löschen und alle Websites abmelden?',async()=>{setPrivacyState(await browser.request('clearBrowserData',{kind:'sites'}));landing=true;currentURL='';title='';}), 'clear-sites',{enabled});
        button(c,470,354,290,42,'HTTP-Cache löschen',()=>confirmPrivacy('Gespeicherten HTTP-Cache löschen?',async()=>{setPrivacyState(await browser.request('clearBrowserData',{kind:'cache'}));}), 'clear-cache',{enabled});
        button(c,776,354,290,42,'Verlauf löschen',()=>confirmPrivacy('Den lokalen Browser-Verlauf löschen?',async()=>store.clearHistory()),'clear-history');
        button(c,1082,354,452,42,'Passwortverwaltung',openPasswords,'passwords',{enabled:vaultEnabled});
        c.text('Cookies und Logins werden laufend gesichert, auch bei Zündung aus. Ohne Sitzungen bleiben sie nur bis zum Schließen.',65,417,17,C.muted);
        button(c,64,bottom-52,680,42,'Sitzungsspeicher zurücksetzen',()=>confirmPrivacy('Gespeicherte Website-Anmeldungen und Cache zurücksetzen? Passwörter bleiben erhalten.',async()=>{setPrivacyState(await browser.request('clearBrowserData',{kind:'sessions-reset'}));landing=true;currentURL='';title='';}),'reset-sessions',{enabled});
        button(c,1288,bottom-52,246,42,'Zurueck',()=>{panel='settings';},'privacy-back');
    }
    function drawPasswords(c,bottom){
        c.text('Passwortverwaltung',64,114,34,C.text);
        c.text('Speichern und Ausfüllen nur auf der passenden HTTPS-Seite. Keine automatische Anmeldung.',65,155,18,C.muted);
        button(c,64,172,544,42,'Zugang aus aktuellem Formular speichern',async()=>{await browser.request('vaultSave');logins=await browser.request('vaultList');note('Zugang verschlüsselt gespeichert');},'vault-save',{enabled:!!browser.child});
        if(!logins.length)c.text('Noch keine gespeicherten Zugänge',65,275,23,C.muted);
        logins.slice(loginOffset,loginOffset+4).forEach((entry,i)=>{
            const x=64+(i%2)*748,y=235+Math.floor(i/2)*88;c.roundRect(x,y,722,76,8,C.panel);
            c.text(fit(c,entry.origin,20,404),x+14,y+29,20,C.text,{literal:true});
            c.text(fit(c,entry.username,17,404),x+14,y+55,17,C.muted,{literal:true});
            button(c,x+438,y+18,148,38,'Ausfüllen',async()=>{await browser.request('vaultFill',{loginId:entry.id});panel=null;enterPage();note('Zugang ausgefüllt');},'vault-fill-'+i,{enabled:!!browser.child});
            button(c,x+596,y+18,112,38,'Löschen',()=>confirmPrivacy('Diesen gespeicherten Zugang löschen?',async()=>{await browser.request('vaultRemove',{loginId:entry.id});logins=await browser.request('vaultList');loginOffset=Math.max(0,Math.min(loginOffset,logins.length-1));},'passwords'),'vault-remove-'+i);
        });
        if(logins.length>4)button(c,64,bottom-52,246,42,'Weitere',()=>{loginOffset=loginOffset+4<logins.length?loginOffset+4:0;},'vault-next');
        button(c,1288,bottom-52,246,42,'Zurueck',()=>{panel='privacy';},'vault-back');
    }
    function drawPrivacyConfirmation(c,bottom){
        c.text('Löschen bestätigen',64,114,34,C.text);
        c.text(privacyConfirmation.label,65,198,24,C.text);
        c.text('Diese Aktion lässt sich nicht rückgängig machen.',65,247,20,C.muted);
        button(c,64,310,320,44,'Abbrechen',()=>{panel=privacyConfirmation.back;privacyConfirmation=null;},'privacy-cancel');
        button(c,410,310,320,44,'Löschen',async()=>{const request=privacyConfirmation;await request.run();panel=request.back;privacyConfirmation=null;note('Daten gelöscht');},'privacy-confirm');
    }
    function drawNetwork(c,bottom){
        c.text('Internet / mobiler Hotspot',64,114,34,C.text);
        const ssid=keyboard==='wifi-ssid'?draft:wifiSSID,secret=keyboard==='wifi-password'?draft:wifiPassword;
        c.text('WLAN-Name (SSID)',65,163,18,C.muted);
        button(c,64,178,700,42,ssid||ascii('WLAN-Namen eingeben'),()=>editURL('wifi-ssid'),'wifi-ssid',{literal:true});
        if(!keyboard)button(c,870,178,300,42,'WLAN-Netze suchen',scanWifi,'wifi-scan',{enabled:!!wifiState.supported&&!wifiBusy&&!wifiState.joining});
        c.text('WPA-Passwort',65,250,18,C.muted);
        button(c,64,265,700,42,secret?'*'.repeat(Math.min(38,secret.length)):'Passwort eingeben',()=>editURL('wifi-password'),'wifi-password');
        button(c,64,331,320,44,wifiBusy||wifiState.joining?'Verbindet ...':'Verbinden',()=>connectWifi(false),'wifi-connect',{primary:true,enabled:wifiState.supported&&!wifiBusy&&!wifiState.joining&&!!ssid&&!!secret});
        button(c,400,331,364,44,'Gespeichertes WLAN verbinden',()=>connectWifi(true),'wifi-reconnect',{enabled:wifiState.supported&&wifiState.saved&&!wifiBusy&&!wifiState.joining});
        const status=wifiState.message||wifiState.error||(wifiState.joining?'Verbindung wird aufgebaut ...':wifiState.connected?'WLAN verbunden: '+wifiState.ssid:'Keine WLAN-Verbindung');
        c.text(fit(c,ascii(status),18,keyboard?910:1460),65,412,18,C.muted,{literal:true});
        c.text(wifiInternet===null?'Zugangsdaten bleiben im geschuetzten WLAN-Dienst der Headunit.':wifiInternet?'Internet erreichbar (HTTPS)':'Internet noch nicht erreichbar',65,446,17,C.muted);
        if(!keyboard){
            button(c,870,331,300,44,'Internet pruefen',async()=>{const r=await browser.request('network');wifiInternet=!!r.https;},'wifi-check',{enabled:!!wifiState.supported});
            button(c,1288,bottom-52,246,42,'Zurueck',()=>{panel='settings';wifiPassword='';draft='';},'wifi-back');
        }
    }
    function drawWifiList(c,bottom){
        c.text('WLAN-Netze in der Umgebung',64,114,34,C.text);
        if(wifiScanning)c.text('WLAN-Netze werden gesucht ...',65,164,21,C.muted);
        else if(wifiScanError)c.text(fit(c,ascii(wifiScanError),19,1460),65,164,19,C.muted,{literal:true});
        else if(!wifiNetworks.length)c.text('Keine sichtbaren WLAN-Netze gefunden',65,164,21,C.muted);
        else{
            c.text('Netz auswählen, danach das Passwort eingeben.',65,154,18,C.muted);
            wifiNetworks.slice(wifiOffset,wifiOffset+5).forEach((network,i)=>{
                const label=network.ssid+'   '+network.signal+' dBm   '+ascii(network.secure?'Gesichert':'Offen');
                button(c,64,170+i*51,1472,43,label,()=>{wifiSSID=network.ssid;wifiPassword='';panel='network';editURL('wifi-password');},'wifi-network-'+i,{literal:true});
            });
        }
        if(!wifiScanning&&wifiNetworks.length>5){
            button(c,64,bottom-52,150,42,'Zurueck',()=>{wifiOffset=Math.max(0,wifiOffset-5);},'wifi-list-prev');
            button(c,230,bottom-52,150,42,'Weitere',()=>{wifiOffset=wifiOffset+5<wifiNetworks.length?wifiOffset+5:0;},'wifi-list-next');
        }
        button(c,400,bottom-52,240,42,'Erneut suchen',scanWifi,'wifi-list-refresh',{enabled:!wifiScanning});
        button(c,1288,bottom-52,246,42,'Zurueck',()=>{panel='network';activity();},'wifi-list-back');
    }
    function clusterStatus(){
        if(clusterVideo.lastStop)return clusterVideo.lastStop;
        if(clusterSource==='maps')return {reason:'navigation'};
        if(!clusterAllowed())return {reason:'park-required'};
        if(!clusterPin&&(!youtubeVideoURL(currentURL)||!media.fullscreen))return {reason:'fullscreen-required'};
        if(clusterPin?sourcePaused():media.paused)return {reason:'paused'};
        const status=clusterVideo.status();
        return !clusterPin&&panel&&status.reason==='playing'?{reason:'settings-open'}:status;
    }
    function drawStreaming(c,bottom){
        c.text('Medien & Streaming',64,114,34,C.text);
        const cluster=clusterStatus();
        const label=clusterVideo.lastStop?'Letzter Video-Stopp: ':'Kombi: ';
        c.text(fit(c,ascii(label)+ascii(clusterReasonText(cluster.reason)),18,716),820,114,18,clusterVideo.lastStop?C.warning:C.muted,{literal:true});
        c.fillRect(64,130,1470,1,C.line);
        c.text('Vollbild zeigt das ganze Video ohne Beschnitt. Drehen und Drücken bleiben aktiv.',65,164,20,C.text);
        if(mediaCaps){
            c.text(mediaCaps.mediaEnabled?'Videowiedergabe in dieser Laufzeit aktiviert':'Videowiedergabe auf der Headunit noch nicht freigegeben',65,205,22,C.text);
            const drm=mediaCaps.drm||{};
            let drmLabel='Widevine nicht verfügbar - geschützte Streams sind nicht bestätigt';
            if(drm.configuration==='configuration-rejected')drmLabel='DRM-Modul nicht verwendbar; Konfiguration prüfen';
            else if(drm.configuration==='no-cdm')drmLabel='Widevine fehlt. Beem-Net im MGU Store aktualisieren.';
            else if(mediaCaps.secure===false)drmLabel='Widevine-Prüfung: zuerst eine HTTPS-Seite öffnen';
            else if(mediaCaps.widevine)drmLabel='Widevine erkannt - Anbieterwiedergabe noch einzeln zu prüfen';
            else if(drm.configured)drmLabel='Widevine installiert, konnte aber nicht geladen werden';
            const drmDetail=drm.configured?([drm.version,drm.error].filter(Boolean).join(' · ')):'';
            c.text(fit(c,ascii(drmLabel)+(drmDetail?' · '+drmDetail:''),20,1470),65,235,20,C.muted,{literal:true});
            c.text('H.264: '+ascii(mediaCaps.h264?'Ja':'Nein')+'   VP9: '+ascii(mediaCaps.vp9?'Ja':'Nein'),65,265,18,C.muted,{literal:true});
            const g=rendererSnapshot;
            if(g&&[g.fps,g.avgUs,g.maxUs].every(Number.isFinite)){
                const label=locale.language.startsWith('de')?'Renderer beim Öffnen':'Renderer at open';
                c.text(label+'  '+g.fps+' fps   ·   '+(g.avgUs/1000).toFixed(1)+' ms avg   ·   '+(g.maxUs/1000).toFixed(1)+' ms max',670,265,18,C.accent,{literal:true});
            }
            c.text(audioLabel(mediaCaps.audio),65,295,18,C.muted);
        }
        [['YouTube','https://www.youtube.com/'],['Netflix','https://www.netflix.com/login'],['Disney+','https://www.disneyplus.com/'],['Prime Video','https://www.primevideo.com/'],['Paramount+','https://www.paramountplus.com/']].forEach((item,i)=>button(c,64+i*296,308,278,48,item[0],()=>browser.newTab(item[1]),'stream-'+i));
        button(c,64,363,352,48,audioBusy===true?'Testton läuft ...':'Testton (1 s)',testAudio,'audio-test',{enabled:!audioBusy&&!!mediaCaps&&mediaCaps.mediaEnabled});
        button(c,450,363,352,48,'Wiedergabe / Pause',async()=>{await browser.mediaAction('toggle');panel=null;enterPage();},'media-toggle',{enabled:!!mediaCaps&&mediaCaps.mediaEnabled});
        button(c,836,363,352,48,'Video-Vollbild',async()=>{
            await browser.mediaAction('fullscreen');
            // A player already in fullscreen won't emit another transition.
            if(panel==='streaming'){panel=null;enterPage();}
        },'media-fullscreen',{enabled:!!mediaCaps&&mediaCaps.mediaEnabled});
        button(c,1222,363,312,48,ascii('Kombi: ')+ascii(clusterLabels[clusterSource]),()=>{
            sourceBack='streaming';panel='cluster-source';
            if(ctx.display)ctx.display.focusKey='tgt:source-maps';
        },'cluster-video-toggle',{primary:clusterSource!=='maps',literal:true});
        button(c,64,bottom-52,450,42,store.data.passengerVideo?'Mitfahrervideo: Ein':'Mitfahrervideo: Aus',()=>{
            panel='passenger-video';
            if(ctx.display)ctx.display.focusKey='tgt:passenger-video-back';
        },'passenger-video-settings');
        const emulator=process.env.MGU_EMULATOR_MODE==='1';
        if(mediaCaps&&mediaCaps.mediaEnabled&&mediaCaps.audio&&mediaCaps.audio.route==='mgu-dynamic'){
            button(c,530,bottom-52,emulator?248:370,42,audioBusy==='file'?'Testton läuft ...':'BMW-Dateitest (M4A)',testPlayerFile,'audio-file-test',
                {enabled:!audioBusy&&!audioWanted});
        }
        if(emulator){
            button(c,790,bottom-52,235,42,mediaBusy?'Video wird erzeugt ...':'Vollbild testen',async()=>{mediaBusy=true;try{await browser.request('mediaDemo');}finally{mediaBusy=false;}},'media-demo',{enabled:!mediaBusy});
            button(c,1036,bottom-52,240,42,'Widevine-Test öffnen',()=>browser.newTab('https://shaka-player-demo.appspot.com/demo/'),'drm-demo');
        }
        button(c,1288,bottom-52,246,42,'Zurueck',()=>backFromPanel(mediaBack,'streaming'),'streaming-back');
    }
    function drawClusterSource(c,bottom){
        const back=()=>{
            panel=sourceBack;
            if(ctx.display)ctx.display.focusKey=panel==='admin'?'tgt:admin-source':'tgt:cluster-video-toggle';
        };
        c.text('Quelle im Kombiinstrument',64,114,34,C.text);
        const choices=[
            ['maps','Waze / Navigation'],
            ['follow','Video im Layout von Maps on Cluster'],
            ['host','Video im Kartenfenster des Designs'],
            ['slot','Video im separaten Kartenfeld']
        ];
        choices.forEach(([source,label],index)=>button(c,64,176+index*66,820,58,label,()=>{
            if(source!=='maps'&&!clusterAllowed())return;
            if(source==='maps')releasePin();
            clusterVideo.reset();clusterSource=source;back();
            if(source!=='maps'&&!clusterPin&&sourceBack!=='admin')note('YouTube im Vollbild starten.');
        },'source-'+source,{enabled:source==='maps'||clusterAllowed(),primary:source===clusterSource}));
        const status=clusterStatus();
        c.text(clusterVideo.lastStop?'Letzter Stopp des Kombi-Videos':'Status des Kombi-Videos',934,181,18,C.accent);
        c.text(fit(c,ascii(clusterReasonText(status.reason)),20,602),934,214,20,clusterVideo.lastStop?C.warning:C.text,{literal:true});
        if(status.detail)c.text(fit(c,status.detail,18,602),934,246,18,C.muted,{literal:true});
        c.text('In Maps zuerst Beem-Net Video wählen.',934,306,20,C.muted);
        c.text('YouTube im Vollbild starten.',934,341,20,C.muted);
        const parking=parkedState();
        c.text(admin.cluster?'Kombi-Test im Stand aktiv':testStatus(parking),934,376,20,admin.cluster?C.warning:C.muted);
        testButton(c,'cluster',934,bottom-52,parking);
        button(c,1288,bottom-52,246,42,'Zurueck',back,'source-back');
    }
    function drawPassengerVideo(c,bottom){
        c.text('Mitfahrervideo während der Fahrt',64,114,34,C.text);
        c.text('Nur für Mitfahrende. Die fahrende Person muss auf den Verkehr achten.',64,169,22,C.text);
        c.text('Örtliche Vorschriften zur Videowiedergabe während der Fahrt beachten.',64,206,20,C.muted);
        c.text('Die Freigabe gilt für den Zentralbildschirm. Kombi und HUD zeigen Video nur in P.',64,381,20,C.muted);
        const acknowledged=store.data.passengerVideo,parking=parkedState();
        const label='Ich bestätige den Hinweis und erlaube Mitfahrervideo.';
        button(c,64,252,700,52,(acknowledged?'[x] ':'[ ] ')+ascii(label),()=>{
            if(!store.data.passengerVideo&&!parkedState().centerAllowed)return;
            store.setPassengerVideo(!store.data.passengerVideo);
        },'passenger-video-ack',{enabled:acknowledged||parking.centerAllowed,primary:acknowledged,literal:true,tip:label});
        if(!acknowledged&&!parking.centerAllowed)c.text(parking.centerReason,64,339,20,C.muted);
        testButton(c,'passenger',818,257,parking);
        c.text(admin.passenger?'Mitfahrer-Test im Stand aktiv':testStatus(parking),818,339,20,admin.passenger?C.warning:C.muted);
        button(c,1288,bottom-52,246,42,'Zurueck',()=>{
            panel='streaming';
            if(ctx.display)ctx.display.focusKey='tgt:passenger-video-settings';
        },'passenger-video-back');
    }
    function drawKeyboard(c,bottom){
        const x=W-SIDE;c.fillRect(x,BAR,SIDE,bottom-BAR,C.panel);c.fillRect(x,BAR,1,bottom-BAR,C.line);
        c.text(String(keyboard).indexOf('vault-')===0?keyboard==='vault-confirm'?'Masterpasswort bestätigen':'Masterpasswort':keyboard==='browser-auth-username'?'Benutzername eingeben':keyboard==='browser-auth-password'?'Passwort eingeben':keyboard==='browser-find'?'Auf der Seite suchen':keyboard==='area'?(locale.language.startsWith('de')?'Gebiet':'Area'):keyboard==='destination'?(locale.language.startsWith('de')?'Ziel':'Destination'):keyboard==='homepage'?'Startseite':keyboard==='url'?'Adresse oder Suche':keyboard==='wifi-ssid'?'WLAN-Name':keyboard==='structured'?'Datum / Uhrzeit':keyboard==='wifi-password'||password?'Passwort eingeben':'Text eingeben',x+22,90,24,C.text);
        button(c,x+SIDE-70,69,50,40,'X',dismissKeyboard,'keyboard-close',{flat:true});
        [['abc','ABC'],['123','123'],['symbols','#+=']].forEach((m,i)=>button(c,x+20+i*146,112,132,38,m[1],()=>{keyMode=m[0];},'mode-'+m[0],{primary:keyMode===m[0]}));
        button(c,x+458,112,122,38,upper?'AA':'Aa',()=>{upper=!upper;},'shift');
        const rows=keyMode==='abc'?locale.keyboard():keyMode==='123'?['1234567890','.,:;?!@-_/','()[]{}%+=']:['.,:;!?@#','%&=+_-~$','/\\|()[]{}','<>*\'"^'];
        rows.forEach((row,r)=>row.split('').forEach((ch,i)=>{
            const value=upper?(ch==='ß'?'ẞ':ch.toUpperCase()):ch;
            button(c,x+20+i*56+(10-row.length)*28,155+r*43,52,40,value,()=>type(value),'key-'+r+'-'+i);
        }));
        if(keyboard==='text')[['Links','ArrowLeft'],['Rechts','ArrowRight'],['Alles','a'],['Tab','Tab'],['Enter','Enter']].forEach((item,i)=>button(c,x+20+i*112,328,104,39,item[0],()=>browser.key(item[1],item[1]==='a'?{ctrl:true}:false),'edit-key-'+i));
        if(keyboard!=='text')c.text(keyboard==='browser-auth-password'?'*'.repeat(Math.min(draft.length,36)):keyboard==='area'||keyboard==='destination'||keyboard==='browser-auth-username'||keyboard==='browser-find'||keyboard==='browser-prompt'?fit(c,draft,18,SIDE-44,true):keyboard==='structured'?(draft||({date:'JJJJ-MM-TT',month:'JJJJ-MM',week:'JJJJ-Www',time:'HH:MM', 'datetime-local':'JJJJ-MM-TTTHH:MM'})[inputType]):keyboard.indexOf('vault-')===0?'*'.repeat(Math.min(draft.length,36)):keyboard.indexOf('wifi-')===0?'WLAN-Daten werden nicht protokolliert.':replaceDraft?'Erstes Zeichen ersetzt die Adresse.':'HTTPS wird automatisch ergaenzt.',x+22,351,18,C.muted,{literal:keyboard==='browser-find'||keyboard==='browser-prompt'||String(keyboard).indexOf('browser-auth-')===0});
        button(c,x+20,371,172,42,'Leerzeichen',()=>type(' '),'space');
        button(c,x+204,371,172,42,keyboard==='text'||keyboard.indexOf('wifi-')===0?'@':'.com',()=>type(keyboard==='text'||keyboard.indexOf('wifi-')===0?'@':'.com'),'suffix');
        button(c,x+388,371,192,42,'Loeschen',()=>{if(keyboard==='text')return browser.key('Backspace');if(replaceDraft){draft='';replaceDraft=false;}else draft=draft.slice(0,-1);},'delete');
        button(c,x+20,418,172,48,'Abbrechen',dismissKeyboard,'cancel');
        button(c,x+204,418,376,48,starting?'Laedt ...':keyboard==='area'||keyboard==='destination'?'Fertig':keyboard==='homepage'?'Speichern':keyboard==='text'||keyboard.indexOf('wifi-')===0||keyboard.indexOf('vault-')===0?'Fertig':'Oeffnen',finishKeyboard,'done',{primary:true});
    }
    renderLoop=ctx.loop('MAIN',12,()=>{
        W=(ctx.display&&ctx.display.browserWidth)||1600;
        if(phoneDisplay){
            const c=ctx.canvas(W,H).clear(C.bg),middle=(H+c.extra)/2;
            tipLabels={};
            if(ctx.display)ctx.display.focusKey='tgt:remote-display-return';
            icon(c,'phone',W/2,middle-92,C.accent);
            c.text('Handy steuert Beem-Net',W/2,middle-38,36,C.text,{align:'center',font:'bold'});
            c.text('Das Bild im Fahrzeug ist pausiert.',W/2,middle+4,22,C.muted,{align:'center'});
            button(c,W/2-168,middle+36,336,58,'Bild im Fahrzeug anzeigen',()=>browser.request('remoteDisplayReturn'),'remote-display-return',{primary:true});
            c.scroll=false;return ui.image('MAIN_GFX',c);
        }
        const showPicture=pictureAllowed(),display=ctx.display,now=Date.now();
        syncFrameDemand(display,showPicture,false);
        const streaming=syncStream(showPicture,display,now);
        const width=store.data.sharp?1280:960,capture=captureWidth(showPicture,display,now);
        const hidden=showPicture&&!nativePrompt()&&!findBar&&!panel&&!keyboard&&(media.fullscreen||(!landing&&webMode&&frame&&(reading||(store.data.autoHide&&now-lastAction>6500))));
        const videoPage=showPicture&&frame&&!landing&&!panel&&!keyboard&&!movie&&!findBar&&!nativePrompt()&&!phoneDisplay;
        const issue=videoPage&&playbackIssues[media.issue];
        const pinnedShortcut=clusterPin&&showPicture&&!panel&&!keyboard&&!nativePrompt()&&!movie&&!phoneDisplay;
        const shortcut=(pinnedShortcut||videoPage&&watchVideo())&&clusterAllowed()&&(!issue||clusterSource!=='maps')&&
            (!hidden||media.fullscreen&&(now<mediaUntil||media.paused));
        // Keep the toolbar recording between pictures, including during
        // scrolling. Layout, hints, focus, controls and the kit heartbeat
        // still invalidate it. Never reuse a skipped or covered draw.
        if(panel!=='maps'&&(area||destination||routeQR))clearRoute();
        const previous=lastWebDraw,previousMenu=lastMenuKey;
        lastWebDraw=lastMenuKey=null;
        const reusable=display&&display.lastWords&&display.own&&display.own()&&display.active('MAIN')&&
            !display.sheet&&!(display.gpu.sock&&display.gpu.sock.bufferSize>0)&&now-display.lastSent<950&&
            !movie&&!keyboard&&!findBar&&!nativePrompt()&&now>=toastUntil&&!storageIssue;
        // The kit keeps the last canvas and its touch targets. Skip even
        // constructing a new one on idle ticks, but leave live panels,
        // animated loading bars and the one-second heartbeat alone.
        if(reusable&&!loading&&!media.fullscreen&&(panel==='settings'||panel==='maps'||panel==='library'||(!panel&&landing))){
            const data=store.data;
            lastMenuKey=[display.place,display.place.extra,display.place.scale,display.focusKey,W,panel,landing,showPicture,
                currentURL,tabs,activeTab,webMode,canBack,canForward,editable,locale.language,!!browser.child,!!frame,
                !!shortcut,clusterVideo.size,clusterVideo.layer&&clusterVideo.canZoom,clusterVideo.zoom,clusterSource,clusterStarting,!!clusterPin,listTab,listOffset,data.history,data.history.length,
                data.bookmarks,data.bookmarks.length,data.quick,data.homepage,data.tablet,data.zoom,data.sharp,data.autoHide,
                data.blockAds,!!admin.until,area,destination,provider];
            if(previousMenu&&lastMenuKey.every((value,i)=>previousMenu[i]===value))return;
        }
        if(reusable&&showPicture&&!landing&&!panel&&frame&&resized&&
            !resizeWork&&!failedSize&&(!media.fullscreen||media.hasSiteControls)){
            const key=[display.place,display.place.extra,display.place.scale,display.focusKey,W,currentURL,tabs,activeTab,webMode,hidden,loading?Math.floor(now/150):0,
                canBack,canForward,editable,locale.language,store.bookmarked(currentURL),media.fullscreen,media.playerMode,media.hasMedia,resized,width,capture];
            key.push(streaming,!!shortcut,clusterVideo.size,clusterVideo.layer&&clusterVideo.canZoom,clusterVideo.zoom,clusterSource,clusterStarting,!!clusterPin,issue,retrying,!!browser.child);
            if(previous&&key.every((value,i)=>previous.key[i]===value)){
                if(previous.frame===frame){lastWebDraw=previous;return;}
                const saved=previous.canvas;
                // Only rewrite the final IMAGE operation. Any overlay or
                // change to the kit recording requires a normal redraw.
                if(saved&&page&&saved.n===previous.end&&saved.u[saved.n-7]===OP.IMAGE&&saved.u[saved.n-6]===IMAGE){
                    saved.n-=7;saved.image(IMAGE,page.x,page.y,page.w,page.h);
                    previous.frame=frame;lastWebDraw=previous;
                    return ui.image('MAIN_GFX',saved);
                }
            }
            lastWebDraw={key,frame};
        }
        const cv=ctx.canvas(W,H).clear(C.bg),bottom=H+cv.extra;
        if(movie){
            page=null;tipLabels={};
            if(showPicture&&movie.playing)nativeBridge.drawMovie(ctx.display,cv,movie.surface.path,0,0,W,bottom-62);
            else cv.text('Film wird geöffnet ...',W/2,bottom/2,27,C.muted,{align:'center'});
            cv.text(fit(cv,movie.name,20,W-300),32,bottom-22,20,C.text,{literal:true});
            button(cv,W-238,bottom-55,206,48,'Film schließen',()=>closeMovie(),'movie-close',{primary:true});
            cv.scroll=false;return ui.image('MAIN_GFX',cv);
        }
        const top=hidden?0:BAR+TABS;tipLabels={};page=null;
        const webSurface=showPicture&&!nativePrompt()&&!panel&&!landing&&gate.check().allowed;
        if(webSurface)page={x:0,y:top,w:W-(keyboard?SIDE:0),h:bottom-top};
        if(!hidden){toolbar(cv);tabstrip(cv,shortcut);}
        if(nativePrompt()||panel==='browser-files'||panel==='browser-permissions')belowTabs(cv,()=>chrome.draw(cv,bottom-TABS,panel));
        else if(panel==='privacy-confirm')belowTabs(cv,()=>drawPrivacyConfirmation(cv,bottom-TABS));
        else if(panel==='passwords')belowTabs(cv,()=>drawPasswords(cv,bottom-TABS));
        else if(panel==='privacy')belowTabs(cv,()=>drawPrivacy(cv,bottom-TABS));
        else if(panel==='wifi-list')belowTabs(cv,()=>drawWifiList(cv,bottom-TABS));
        else if(panel==='maps')belowTabs(cv,()=>drawMaps(cv,bottom-TABS));
        else if(panel==='streaming')belowTabs(cv,()=>drawStreaming(cv,bottom-TABS));
        else if(panel==='cluster-source')belowTabs(cv,()=>drawClusterSource(cv,bottom-TABS));
        else if(panel==='passenger-video')belowTabs(cv,()=>drawPassengerVideo(cv,bottom-TABS));
        else if(panel==='network')belowTabs(cv,()=>drawNetwork(cv,bottom-TABS));
        else if(panel==='settings')belowTabs(cv,()=>drawSettings(cv,bottom-TABS));
        else if(panel==='admin')belowTabs(cv,()=>drawAdmin(cv,bottom-TABS));
        else if(panel==='remote')belowTabs(cv,()=>drawRemote(cv,bottom-TABS));
        else if(landing||panel==='library'){
            if(!keyboard)drawStart(cv,bottom);
            else{
                globe(cv,68,152);
                cv.text('Adresse oder Suche',115,163,34,C.text);
                cv.text('Adresse eingeben oder das Web durchsuchen.',46,224,21,C.muted);
                cv.text('Drehen zum Auswählen. Drücken zum Eingeben.',46,265,21,C.muted);
            }
        }
        else if(!showPicture){cv.text(parkedState().centerReason||'Bild nur im Stand und in P',W/2,280,27,C.muted,{align:'center'});}
        else if(frame&&gate.check().allowed){
            page={x:0,y:top,w:W-(keyboard?SIDE:0),h:bottom-top};
            if(!streaming||!nativeBridge.drawMovie(display,cv,streamSurface.path,page.x,page.y,page.w,page.h))
                cv.image(IMAGE,page.x,page.y,page.w,page.h);
            if(lastWebDraw&&cv.u&&display.gpu.native){lastWebDraw.canvas=cv;lastWebDraw.end=cv.n;}
            if(!keyboard&&!media.fullscreen){cv.target(page.x,page.y,page.w,page.h,enterPage,'page-controller');cv.targets[cv.targets.length-1].controllerOnly=true;tipLabels['page-controller']='Webseite steuern';}
        }else{cv.text(loading||browser.child&&!landing?'Seite wird geladen ...':'Browser bereit',W/2,280,27,C.muted,{align:'center'});}
        // Bootstrap a newly committed native view even before its first frame.
        // Waiting for an image before resizing can leave Ozone with no paint
        // and no hit-test surface after navigation.
        if(webSurface&&browser.child&&page){
            const {height,zoom}=pageSize(page.w,page.h);
            resizeView(width,height,zoom,capture,now);
        }
        if(hidden&&!media.fullscreen){
            cv.roundRect(12,8,72,44,5,C.panel);icon(cv,'more',48,30,C.text);
            cv.target(12,8,72,44,()=>{browser.cancelController();webMode=false;reading=false;activity();},'show-toolbar');tipLabels['show-toolbar']='Browserleiste anzeigen';
        }
        if(showPicture&&media.fullscreen&&media.playerMode&&!nativePrompt()&&!panel&&!keyboard&&!media.hasSiteControls)drawVideoControls(cv,bottom);
        if(hidden&&shortcut)videoShortcut(cv,22,78,true);
        if(issue){
            const y=top+12;
            cv.roundRect(W/2-246,y,492,60,6,C.panel);
            cv.text(issue,W/2-226,y+37,20,C.warning);
            button(cv,W/2-18,y+6,256,48,watchVideo()?'Video erneut starten':'Seite neu laden',
                retryPlayback,'retry-playback',{primary:true,enabled:!retrying});
        }
        if(keyboard){cv.targets=cv.targets.filter(t=>t.y<BAR+TABS||t.x+t.w<=W-SIDE);belowTabs(cv,()=>drawKeyboard(cv,bottom-TABS),true);}
        if(findBar&&!nativePrompt()&&!panel&&!keyboard)drawFind(cv,top);
        if(panel==='network'&&!wifiStatusWork&&!wifiBusy&&now-wifiPoll>2500)safe(refreshWifi);
        if(panel==='remote'&&remoteState&&remoteState.active&&!remoteBusy&&!remoteStatusWork&&now-remotePoll>2000)safe(refreshRemote);
        const focused=ctx.display&&ctx.display.focusKey,focusedKey=focused&&focused.slice(0,4)==='tgt:'?focused.slice(4):'';
        const hint=Date.now()<toastUntil?toast:storageIssue||!webMode&&!keyboard&&!panel&&!landing&&tipLabels[focusedKey];
        if(hint&&(!media.fullscreen||now<toastUntil&&clusterVideo.lastStop&&hint===clusterReasonText(clusterVideo.lastStop.reason))){
            const text=fit(cv,ascii(hint),19,W-80),w=Math.ceil(cv.textWidth(text,19,{literal:true}))+44;
            const y=panel||keyboard?BAR+2:bottom-46;
            cv.roundRect((W-w)/2,y,w,38,5,C.field);
            cv.fillRect((W-w)/2,y+4,3,30,C.accent);
            cv.text(text,W/2,y+26,19,C.text,{align:'center',literal:true});
        }
        cv.scroll=false;return ui.image('MAIN_GFX',cv);
    });
    process.once('exit',()=>{store.flushHistory();clusterVideo.stop();if(streamSurface)try{streamSurface.remove();}catch(e){}if(movie)try{movie.surface.remove();}catch(e){}locale.close();browser.destroy();});
}});
