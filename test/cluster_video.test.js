'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),net=require('net'),os=require('os'),path=require('path'),vm=require('vm');
const {once}=require('events');
const ClusterVideo=require('../src/cluster_video');
const clusterServices=require('./fixtures/cluster_services');
const {WIDTH,HEIGHT,ATLAS_BYTES,captureScript,captureCall,pinnedCall}=require('../src/cluster_video_source');

function videoContext(changes){
    const document={};
    class Video {}
    const video=Object.assign(new Video(),{ownerDocument:document,isConnected:true,readyState:2,videoWidth:640,videoHeight:360},changes);
    document.fullscreenElement=video;
    document.createElement=()=>({getContext:()=>({
        clearRect(){},
        drawImage(element,x,y,w,h){assert.equal(element,video);assert.deepEqual([x,y,w,h],[0,0,WIDTH,HEIGHT]);},
        getImageData(){return {data:Buffer.alloc(WIDTH*HEIGHT*4)};}
    })});
    const location={href:'https://www.youtube.com/watch?v=fixture'};
    return {document,video,location,HTMLVideoElement:Video,URL,btoa};
}

test('Cluster capture selects a clear fullscreen YouTube video and uses the renderer’s YUV atlas',()=>{
    const atlas=vm.runInNewContext(captureScript,videoContext());
    const bytes=Buffer.from(atlas,'base64');
    assert.equal(bytes.length,ATLAS_BYTES);
    assert(bytes.subarray(0,WIDTH*HEIGHT).every(byte=>byte===16));
    assert(bytes.subarray(WIDTH*HEIGHT).every(byte=>byte===128));
    for(const changes of [{paused:true},{mediaKeys:{}},{srcObject:{}},{ended:true},{seeking:true}]){
        assert.equal(vm.runInNewContext(captureScript,videoContext(changes)),null);
    }
    const page=videoContext();
    page.document.fullscreenElement=null;
    assert.equal(vm.runInNewContext(captureScript,page),null);
    const foreign=videoContext();foreign.location.href='https://www.youtube.com.evil.example/watch?v=fixture';
    assert.equal(vm.runInNewContext(captureScript,foreign),null);
});

test('Only the captured fullscreen element can continue inline on the same YouTube watch page',()=>{
    const page=vm.createContext(videoContext());
    const watch=page.location.href;
    page.document.fullscreenElement=null;
    assert.equal(vm.runInContext(captureScript,page),null);
    assert.equal(vm.runInContext(pinnedCall,page),null);
    page.document.fullscreenElement=page.video;
    const first=vm.runInContext(captureCall,page);
    assert(first);
    page.document.fullscreenElement=null;
    assert.equal(vm.runInContext(pinnedCall,page),first);
    page.location.href=watch+'&t=20s';
    assert.equal(vm.runInContext(pinnedCall,page),first);
    for(const url of ['https://www.youtube.com/watch?v=other','https://example.org/watch?v=fixture']){
        page.location.href=url;
        assert.equal(vm.runInContext(pinnedCall,page),null);
    }
    page.location.href=watch;
    for(const [key,value] of Object.entries({paused:true,ended:true,mediaKeys:{},srcObject:{},isConnected:false})){
        const previous=page.video[key];page.video[key]=value;
        assert.equal(vm.runInContext(pinnedCall,page),null);
        page.video[key]=previous;
    }
    page.document.hidden=true;
    page.video.getVideoPlaybackQuality=()=>({totalVideoFrames:7});
    assert.equal(vm.runInContext(pinnedCall,page),first);
    assert.equal(vm.runInContext(pinnedCall,page),'waiting');
    assert.equal(vm.runInContext(captureCall,page),null,'A new capture still requires fullscreen');
});

test('Tablet redirects can send clear watch videos without broadening capture to other pages',()=>{
    const page=videoContext();
    page.location.href='https://m.youtube.com/watch?v=fixture';
    assert.equal(Buffer.from(vm.runInNewContext(captureScript,page),'base64').length,ATLAS_BYTES);
    page.video.mediaKeys={};
    assert.equal(vm.runInNewContext(captureScript,page),null);
    page.video.mediaKeys=null;
    for(const url of ['https://m.youtube.com/watch?v=','https://m.youtube.com/shorts/foo',
        'https://m.youtube.com.example/watch?v=foo','http://m.youtube.com/watch?v=foo',
        'https://m.youtube.com:444/watch?v=foo','https://www.netflix.com/watch?v=foo']){
        page.location.href=url;
        assert.equal(vm.runInNewContext(captureScript,page),null,url);
    }
});

test('The cluster capture reuses its canvas and YUV buffer and replaces a tainted canvas',()=>{
    const page=videoContext();
    let canvases=0,atlases=0,clears=0,tainted=false;
    page.Uint8Array=function(size){atlases++;return new Uint8Array(size);};
    page.document.createElement=()=>{
        canvases++;
        return {getContext:()=>({
            clearRect(x,y,w,h){assert.deepEqual([x,y,w,h],[0,0,WIDTH,HEIGHT]);clears++;},
            drawImage(video,x,y,w,h){assert.equal(video,page.video);assert.equal(h,HEIGHT);assert.equal(w,video.videoWidth===640?WIDTH:180);},
            getImageData(){if(tainted)throw Error('Tainted readback');return {data:Buffer.alloc(WIDTH*HEIGHT*4)};}
        })};
    };
    vm.createContext(page);
    const first=vm.runInContext(captureScript,page);
    page.video.videoWidth=360;
    assert.equal(vm.runInContext(captureCall,page),first);
    assert.deepEqual([canvases,atlases,clears],[1,1,2]);
    tainted=true;assert.equal(vm.runInContext(captureCall,page),null);
    tainted=false;assert.equal(vm.runInContext(captureCall,page),first);
    assert.deepEqual([canvases,atlases,clears],[2,1,4]);
});

test('Cluster preview follows map host placement and discards frames after a hide or loss of Park', {timeout:6000},async t=>{
    const services=await clusterServices();
    const {socketPath,controlPath,messages,holds,host}=services;
    let parked=true,standalone=false,failed=0;
    services.setAck(false);
    const atlas=Buffer.alloc(ATLAS_BYTES).toString('base64');
    let captures=0,finishCapture,hold=false;
    const video=new ClusterVideo({socketPath,controlPath,standalone:()=>standalone,allowed:()=>parked,failed:()=>{failed++;parked=false;},
        capture:()=>{captures++;return hold?new Promise(resolve=>{finishCapture=resolve;}):atlas;}});
    const until=async predicate=>{
        const end=Date.now()+1500;
        while(!predicate()){
            if(Date.now()>end)throw Error('Timed out waiting for renderer event');
            await new Promise(resolve=>setTimeout(resolve,5));
        }
    };
    const frames=()=>messages.filter(m=>m.type===0x46);
    t.after(()=>{video.stop();return services.close();});
    const timer=setInterval(()=>video.update(),10);
    t.after(()=>clearInterval(timer));
    await until(()=>video.targets);
    assert.equal(video.status().reason,'waiting-window');
    video.update();assert.equal(captures,0,'no capture without a host');
    host();
    await until(()=>holds.includes(1));
    assert.equal(frames().length,0,'no video while waiting for map_held');
    services.acknowledgeHold();
    await until(()=>frames().length);
    const first=messages.find(m=>m.op==='layer');
    assert.deepEqual([first.target,first.hosted,first.x,first.y,first.w,first.h],['panel','map',100,100,640,360]);
    assert.equal(first.exclusive,0);assert.equal(first.contend,0);
    assert.deepEqual(frames()[0],{type:0x46,ref:1,rects:0,bytes:ATLAS_BYTES});
    host({x:310,y:44,w:320,h:180});
    await until(()=>messages.some(m=>m.op==='set'));
    assert.deepEqual(messages.find(m=>m.op==='set'),{op:'set',ref:1,x:310,y:44,w:320,h:180});
    host({x:310,y:44,w:320,h:180,host_token:425});
    await until(()=>messages.some(m=>m.op==='set'&&m.host_token===425));
    hold=true;
    await until(()=>finishCapture);
    host({shown:0});
    await until(()=>messages.some(m=>m.op==='drop'));
    const beforeHide=frames().length;
    finishCapture(atlas);finishCapture=null;
    await until(()=>!video.inFlight);
    assert.equal(frames().length,beforeHide);
    await until(()=>holds.includes(0)&&video.targets);
    host({into:'hud',x:799});
    host({into:''});
    host({target:'widget'});
    hold=false;
    host({into:'hud',x:0,y:0,w:640,h:360});
    await until(()=>frames().length>beforeHide);
    assert.deepEqual(messages.filter(m=>m.op==='layer').map(m=>m.target),['panel','hud']);
    hold=true;
    await until(()=>finishCapture);
    const beforeDrive=frames().length,closed=once(services.rendererPeer,'close');
    parked=false;video.update();finishCapture(atlas);
    await closed;
    assert.equal(frames().length,beforeDrive);
    await until(()=>holds.filter(v=>v===0).length===2);
    assert.equal(failed,0);
    hold=false;parked=true;standalone=true;
    await until(()=>frames().length>beforeDrive);
    const slot=messages.filter(m=>m.op==='layer').pop();
    assert.deepEqual([slot.target,slot.hosted,slot.w,slot.h],['map','',853,480]);
    await until(()=>holds.filter(v=>v===1).length>=4);
    services.controlPeer.destroy();
    await until(()=>failed===1&&!video.socket);
    const afterLoss=frames().length;
    video.update();assert.equal(frames().length,afterLoss);
});

test('A busy or older map service keeps navigation and receives no hold command', {timeout:4000},async t=>{
    const MapOutputHold=require('../src/map_output_hold');
    const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beem-map-owner-'));
    const controlPath=path.join(folder,'ctl.sock');
    let status,commands='';
    const server=net.createServer(peer=>{
        peer.on('data',data=>{commands+=data;});
        peer.end(JSON.stringify(status)+'\n');
    });
    t.after(()=>{server.close();fs.rmSync(folder,{recursive:true,force:true});});
    const listening=once(server,'listening');server.listen(controlPath);await listening;
    for(status of [{ev:'status',state:'error',reason:'busy'},{ev:'status',state:'showing'},{ev:'status',map_held:1}]){
        let lost;
        const loss=new Promise(resolve=>{lost=resolve;});
        const hold=new MapOutputHold(controlPath,lost);
        await loss;
        assert.equal(hold.ready(),false);
        hold.close();
    }
    assert.equal(commands,'');
});

test('Cluster capture waits for presentation and rechecks eligibility before reading pixels',async()=>{
    for(const changes of [{},{paused:true},{mediaKeys:{}},{error:{code:2}},{isConnected:false}]){
        const page=videoContext();
        let present,draws=0;
        const create=page.document.createElement;
        page.document.createElement=()=>{draws++;return create();};
        page.video.requestVideoFrameCallback=callback=>{present=callback;return 1;};
        const pending=vm.runInNewContext(captureScript,Object.assign(page,{setTimeout,clearTimeout}));
        assert.equal(draws,0);
        Object.assign(page.video,changes);
        present();
        const frame=await pending;
        if(Object.keys(changes).length){
            assert.equal(frame,null);
            assert.equal(draws,0);
        }else{
            assert.equal(Buffer.from(frame,'base64').length,ATLAS_BYTES);
            assert.equal(draws,1);
        }
    }
});

test('Cluster waits through a brief seek or rebuffer but never sends an old picture',async()=>{
    for(const changes of [{seeking:true},{readyState:1}]){
        const page=videoContext(changes);
        let present,timeout,cancelled=false;
        page.video.requestVideoFrameCallback=fn=>{present=fn;return 42;};
        page.video.cancelVideoFrameCallback=id=>{assert.equal(id,42);cancelled=true;};
        const ctx=vm.createContext(Object.assign(page,{setTimeout:fn=>{timeout=fn;},clearTimeout(){}}));
        const pending=vm.runInContext(captureScript,ctx);
        present();
        assert(!cancelled);
        Object.assign(page.video,{seeking:false,readyState:3});
        present();
        assert.equal(Buffer.from(await pending,'base64').length,ATLAS_BYTES);
        Object.assign(page.video,changes);
        const stalled=vm.runInContext(captureCall,ctx);
        timeout();
        assert.equal(await stalled,null);
        assert(cancelled);
        const blocked=vm.runInContext(captureCall,ctx);
        page.video.mediaKeys={};
        present();
        assert.equal(await blocked,null);
    }
});

test('A delayed compositor reuses its queued callback and reads only new, non-dropped pictures',async()=>{
    const page=videoContext();
    let present,timeout,count=8,dropped=1,requests=0;
    page.document.addEventListener=page.document.removeEventListener=()=>{};
    page.video.requestVideoFrameCallback=fn=>{present=fn;return ++requests;};
    page.video.cancelVideoFrameCallback=()=>{};
    page.video.getVideoPlaybackQuality=()=>({totalVideoFrames:count,droppedVideoFrames:dropped});
    const ctx=vm.createContext(Object.assign(page,{setTimeout:fn=>{timeout=fn;},clearTimeout(){}}));
    const first=vm.runInContext(captureScript,ctx);
    present();assert(await first);
    assert.equal(requests,2);
    const next=vm.runInContext(pinnedCall,ctx);
    assert.equal(requests,2,'Do not cancel the next presentation when the socket is fast');
    count++;timeout();assert.equal(Buffer.from(await next,'base64').length,ATLAS_BYTES);
    const late=vm.runInContext(pinnedCall,ctx);
    count++;dropped++;timeout();assert.equal(await late,'waiting');
    const resumed=vm.runInContext(pinnedCall,ctx);
    present();assert(await resumed);
    const protectedFrame=vm.runInContext(pinnedCall,ctx);
    count++;page.video.mediaKeys={};timeout();assert.equal(await protectedFrame,null);
});

test('An eligible pinned video can resume after a missed callback without sending stale pixels',async()=>{
    const page=videoContext();
    let present,timeout;
    page.document.addEventListener=page.document.removeEventListener=()=>{};
    page.video.requestVideoFrameCallback=fn=>{present=fn;return 7;};
    page.video.cancelVideoFrameCallback=()=>{};
    const ctx=vm.createContext(Object.assign(page,{setTimeout:fn=>{timeout=fn;},clearTimeout(){}}));
    const first=vm.runInContext(captureScript,ctx);
    present();assert(await first);
    page.video.readyState=1;
    const missed=vm.runInContext(pinnedCall,ctx);
    timeout();assert.equal(await missed,'waiting');
    page.video.readyState=3;
    const resumed=vm.runInContext(pinnedCall,ctx);
    present();assert.equal(Buffer.from(await resumed,'base64').length,ATLAS_BYTES);
    const blocked=vm.runInContext(pinnedCall,ctx);
    page.video.paused=true;
    timeout();assert.equal(await blocked,null);
});

async function waitForRenderer(predicate){
    const end=Date.now()+1800;
    while(!predicate()){
        if(Date.now()>end)throw Error('Timeout waiting for '+predicate);
        await new Promise(resolve=>setTimeout(resolve,5));
    }
}

test('Maps settling, a lost control socket and a fast return all require a fresh handoff',{timeout:7000},async t=>{
    const services=await clusterServices(null,{cluster:1,target:'map',map_window:{x:0,y:0,w:1088,h:480}});
    const pixels=Buffer.alloc(ATLAS_BYTES),failures=[];
    let active=true;
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        followMaps:()=>true,allowed:()=>active,capture:()=>pixels,failed:reason=>{failures.push(reason);active=false;}});
    const timer=setInterval(()=>video.update(),30);
    t.after(()=>{clearInterval(timer);video.stop();return services.close();});
    services.busyFor(800);
    video.update();
    await waitForRenderer(()=>services.frameCount()>0||failures.length);
    assert.deepEqual(failures,[]);
    assert(services.attempts>1&&services.attempts<=5);
    const attempts=services.attempts;
    await waitForRenderer(()=>!video.retries);
    assert(video.sentRate()>0,'Report the rate of pictures sent to the cluster');
    services.setAck(false);
    services.controlPeer.destroy();
    await waitForRenderer(()=>services.attempts>attempts&&video.hold&&video.hold.sentAt!==null);
    const frames=services.frameCount();
    assert(!video.layer&&services.messages.some(m=>m.op==='drop'));
    await new Promise(resolve=>setTimeout(resolve,80));
    assert.equal(services.frameCount(),frames,'No video until Maps grants the window again');
    services.acknowledgeHold();
    await waitForRenderer(()=>services.frameCount()>frames);
    assert.deepEqual(failures,[]);
    active=false;video.stop();
    assert.equal(video.sentRate(),null);
    await waitForRenderer(()=>services.holds.includes(0));
    active=true;video.reset();video.update();
    await waitForRenderer(()=>services.frameCount()>frames+2);
    services.mapStatus({cluster:0},0);
    await waitForRenderer(()=>!active);
    assert.deepEqual(failures,['disabled']);
});

test('A renderer restart releases Maps and waits for a fresh grant before resuming',{timeout:5000},async t=>{
    const services=await clusterServices(null,{cluster:1,target:'map',map_window:{x:0,y:0,w:1088,h:480}});
    let active=true,captures=0;
    const pixels=Buffer.alloc(ATLAS_BYTES),failures=[];
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        followMaps:()=>true,allowed:()=>active,capture:()=>{captures++;return pixels;},failed:r=>{failures.push(r);active=false;}});
    const timer=setInterval(()=>video.update(),30);
    t.after(()=>{clearInterval(timer);video.stop();return services.close();});
    services.setAck(false);
    video.update();
    await waitForRenderer(()=>services.holds.includes(1));
    assert.equal(captures,1,'Use the fresh probe to request the hold without a redundant capture');
    services.acknowledgeHold();
    await waitForRenderer(()=>services.frameCount()>0);
    services.setAck(false);
    services.rendererPeer.destroy();
    await waitForRenderer(()=>services.holds.includes(0));
    await waitForRenderer(()=>services.attempts===2&&video.hold&&video.hold.sentAt!==null);
    assert.equal(video.status().reason,'reconnecting');
    assert(!video.layer);
    services.acknowledgeHold();
    await waitForRenderer(()=>video.layer);
    assert.equal(services.messages.filter(m=>m.op==='layer').length,2);
    assert.deepEqual(failures,[]);
    // Maps revoking the grant is definitive, unlike an interrupted socket.
    services.mapStatus({},0);
    await waitForRenderer(()=>!active);
    assert.deepEqual(failures,['unavailable']);
    assert.equal(services.attempts,2);
});

test('A busy Maps retry is bounded and cancelled immediately on deselection',{timeout:6000},async t=>{
    const services=await clusterServices(null,{cluster:1,target:'map',map_window:{x:0,y:0,w:1088,h:480}});
    const failures=[],pixels=Buffer.alloc(ATLAS_BYTES);
    let active=true;
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        followMaps:()=>true,allowed:()=>active,capture:()=>pixels,failed:reason=>{failures.push(reason);active=false;}});
    const timer=setInterval(()=>video.update(),30);
    t.after(()=>{clearInterval(timer);video.stop();return services.close();});
    services.busyFor(8000);
    video.update();
    await waitForRenderer(()=>services.attempts>0);
    active=false;video.stop();
    await new Promise(resolve=>setTimeout(resolve,450));
    assert.equal(services.attempts,1);
    active=true;video.reset();video.update();
    await waitForRenderer(()=>failures.length);
    assert.deepEqual(failures,['busy']);
    assert(services.attempts>2&&services.attempts<=6);
    assert.deepEqual(services.holds,[]);
    assert(!video.socket&&!video.timer);
});

test('A short wait after the Maps grant can resume but a continued stall releases the slot',{timeout:5000},async t=>{
    const services=await clusterServices();
    const pixels=Buffer.alloc(ATLAS_BYTES);
    let granted=0;
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        standalone:()=>true,allowed:()=>true,failed:()=>assert.fail('renderer failed'),
        capture:()=>!video.hold||!video.hold.held||++granted===2?pixels:'waiting'});
    t.after(()=>{video.stop();return services.close();});
    video.update();
    await waitForRenderer(()=>services.holds.includes(0));
    assert.equal(services.frameCount(),1);
    assert.equal(video.status().reason,'frame-lost');
    assert(!video.socket&&!video.timer);
});

test('Repeated renderer caps do not postpone every scheduled frame',{timeout:5000},async t=>{
    const services=await clusterServices();
    const pixels=Buffer.alloc(ATLAS_BYTES);
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        standalone:()=>true,allowed:()=>true,capture:()=>pixels,failed:()=>assert.fail('renderer failed')});
    let caps;
    t.after(()=>{clearInterval(caps);video.stop();return services.close();});
    video.update();
    await waitForRenderer(()=>services.frameCount());
    services.cap(30);
    await waitForRenderer(()=>video.fps===30);
    const start=services.frameCount();
    caps=setInterval(()=>services.cap(30),8);
    await new Promise(resolve=>setTimeout(resolve,250));
    assert(services.frameCount()>=start+3,'Faster control traffic must not starve playback');
    assert.equal(services.messages.filter(m=>m.op==='layer').length,1);
    assert(!services.holds.includes(0));
});

test('Cluster paces itself between UI ticks, observes renderer caps and stops without another UI tick',{timeout:5000},async t=>{
    const services=await clusterServices();
    const pixels=Buffer.alloc(ATLAS_BYTES,128);
    let allowed=true,requests=0,finish;
    const video=new ClusterVideo({
        socketPath:services.socketPath,controlPath:services.controlPath,standalone:()=>true,
        allowed:()=>allowed,failed:()=>assert.fail('renderer rejected video'),
        capture:()=>{
            requests++;
            if(requests===4)return new Promise(resolve=>{finish=resolve;});
            return pixels;
        }
    });
    t.after(()=>{video.stop();return services.close();});
    const wait=waitForRenderer;
    video.update();
    await wait(()=>finish);
    assert.equal(services.messages.find(m=>m.op==='layer').fps,60);
    services.cap(30);
    await wait(()=>video.fps===30);
    await new Promise(resolve=>setTimeout(resolve,60));
    assert.equal(requests,4,'slow capture must not queue more requests');
    finish(pixels);
    await wait(()=>services.frameCount()>=5);
    services.cap(0);
    await wait(()=>video.fps===60);
    const before=services.frameCount();
    await wait(()=>services.frameCount()>before);
    allowed=false;
    await wait(()=>services.holds.includes(0));
    assert.equal(video.timer,null);
    assert.equal(video.socket,null);
    assert.equal(services.messages.filter(m=>m.op==='drop').length,1);
});

test('The Maps layout preserves the applied rectangle and the instrument strip',()=>{
    const {mapsPlacement}=ClusterVideo;
    const targets={map:{w:1088,h:480},panel:{w:1920,h:720},hud:{w:800,h:480}};
    const panel={cluster:1,map_held:0,target:'panel',upper_panel:1,cluster_layout:0,map_window:{x:228,y:0,w:1464,h:646}};
    assert.deepEqual(mapsPlacement(panel,targets),{target:'panel',hosted:'',x:386,y:0,w:1148,h:646});
    // The 50% bottom-right preset uses the applied anchor.
    assert.deepEqual(mapsPlacement({...panel,cluster_layout:14},targets),{target:'panel',hosted:'',x:1009,y:242,w:574,h:323});
    assert.deepEqual(mapsPlacement({...panel,cluster_layout:95,cluster_layout_limited:1},targets),mapsPlacement(panel,targets));
    const slot={cluster:1,map_held:0,target:'map',map_window:{x:40,y:50,w:880,h:400}};
    assert.deepEqual(mapsPlacement(slot,targets),{target:'map',hosted:'',x:124,y:50,w:711,h:400});
    const host={into:'panel',shown:1,x:400,y:540,w:700,h:160};
    const hosted={...panel,hosted:1,map_window:{x:500,y:560,w:400,h:120}};
    assert.deepEqual(mapsPlacement(hosted,targets,host),{target:'panel',hosted:'map',x:623,y:560,w:153,h:86});
    for(const change of [{cluster:0},{cluster:null},{map_held:1},{target:'hud'},{map_window:null}])
        assert.equal(mapsPlacement({...panel,...change},targets),null);
    assert.equal(mapsPlacement(hosted,targets,{...host,shown:0}),null);
    assert.equal(mapsPlacement(hosted,targets,{...host,into:'hud'}),null);
    assert.equal(mapsPlacement(slot,targets,host),null,'a newly hosted map cannot be replaced in the original slot');
});

test('A rejected cluster layer keeps its renderer reason after releasing the map hold',{timeout:5000},async t=>{
    const services=await clusterServices();let reason,allowed=true;
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        standalone:()=>true,allowed:()=>allowed,capture:()=>Buffer.alloc(ATLAS_BYTES),failed:code=>{reason=code;allowed=false;}});
    t.after(()=>{video.stop();return services.close();});
    const timer=setInterval(()=>video.update(),10);t.after(()=>clearInterval(timer));
    const until=async predicate=>{for(let attempt=0;attempt<160;attempt++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('Cluster renderer event did not arrive');};
    await until(()=>services.frameCount()>0);assert.equal(video.status().reason,'playing');
    services.rendererEvent({ev:'error',ref:1,reason:'pixel memory\x00 is full'});
    await until(()=>reason&&services.holds.includes(0));
    video.update();
    assert.deepEqual(video.status(),{reason:'renderer-refused',detail:'pixel memory  is full'});
});

test('Maps layout hands over only after applied geometry and an acknowledged hold', {timeout:7000},async t=>{
    const services=await clusterServices(null,{cluster:1,target:'panel',hosted:1});
    let allowed=true, failure=null,captures=0;
    const pixels=Buffer.alloc(ATLAS_BYTES,92);
    const video=new ClusterVideo({
        socketPath:services.socketPath,controlPath:services.controlPath,followMaps:()=>true,
        allowed:()=>allowed,failed:reason=>{failure=reason;allowed=false;},
        capture:()=>{captures++;return pixels;}
    });
    const wait=async predicate=>{
        const end=Date.now()+1600;
        while(!predicate()){
            if(Date.now()>end)throw Error('Timed out waiting for '+predicate);
            await new Promise(resolve=>setTimeout(resolve,5));
        }
    };
    const timer=setInterval(()=>video.update(),15);
    t.after(()=>{clearInterval(timer);video.stop();return services.close();});
    services.setAck(false);
    await wait(()=>video.hold&&video.hold.status);
    assert.equal(captures,1,'probe a source once while waiting for maps geometry');
    assert.equal(services.holds.length,0);
    services.host({x:480,y:320,w:640,h:400,host_token:90});
    services.host({x:480,y:320,w:640,h:400,host_token:91});
    services.mapStatus({map_window:{x:520,y:330,w:500,h:360}});
    await wait(()=>services.holds.includes(1));
    assert.equal(services.frameCount(),0);
    services.acknowledgeHold();
    await wait(()=>services.frameCount()>0);
    const first=services.messages.find(message=>message.op==='layer');
    assert.deepEqual([first.target,first.hosted,first.x,first.y,first.w,first.h],['panel','map',520,347,500,281]);
    assert.equal(first.host_token,91);
    video.setSize(75);video.setSize(50);video.setSize(160);video.cycleZoom();video.setSize(100);
    await wait(()=>services.messages.filter(m=>m.op==='set').length===3);
    assert.deepEqual(services.messages.filter(m=>m.op==='set'),[
        {op:'set',ref:1,x:582,y:382,w:375,h:210,host_token:91},
        {op:'set',ref:1,x:645,y:417,w:250,h:140,host_token:91},
        {op:'set',ref:1,x:520,y:347,w:500,h:281,host_token:91}
    ]);
    assert(!services.messages.some(m=>m.op==='video_zoom'||m.op==='drop'));
    assert.equal(services.messages.filter(m=>m.op==='layer').length,1);
    assert(!services.holds.includes(0));
    assert.equal(first.exclusive,0);
    services.host({shown:0,x:480,y:320,w:640,h:400});
    await wait(()=>services.holds.includes(0));
    const {messages}=services;
    assert(messages.findIndex(m=>m.op==='drop')<messages.findIndex(m=>m.op==='status'));
    assert.equal(services.frameCount()>0,true);
    await wait(()=>video.hold&&video.hold.status&&video.hold.sentAt===null);
    const stoppedAt=services.frameCount();
    services.mapStatus({cluster:0});
    await wait(()=>failure==='disabled');
    assert.equal(services.frameCount(),stoppedAt);
    assert.equal(services.holds.filter(n=>n===1).length,1,'disabling Maps leaves navigation ownership alone');
});

test('iDrive 8 follows the actual Maps slot and drops the layer before returning navigation',{timeout:5000},async t=>{
    const services=await clusterServices(null,{cluster:1,target:'map',map_window:{x:0,y:0,w:874,h:749}},
        {ev:'hello',backend:'id8',targets:'map:874x749,hud:353x203,guide:702x213,widget:2240x896,popup:2240x896'});
    let allowed=true,reason='';
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        followMaps:()=>true,allowed:()=>allowed,capture:()=>Buffer.alloc(ATLAS_BYTES),
        failed:code=>{reason=code;allowed=false;}});
    const wait=async ready=>{
        for(let attempt=0;attempt<160;attempt++){
            if(ready())return;
            assert.equal(reason,'');
            await new Promise(resolve=>setTimeout(resolve,10));
        }
        assert.fail('Timed out waiting for iDrive 8 renderer');
    };
    const timer=setInterval(()=>video.update(),10);
    t.after(()=>{clearInterval(timer);video.stop();return services.close();});
    services.setAck(false);
    await wait(()=>services.holds.includes(1));
    assert.equal(services.frameCount(),0);
    assert.deepEqual(Object.keys(video.targets),['map']);
    services.acknowledgeHold();
    await wait(()=>services.frameCount()>0);
    const layer=services.messages.find(m=>m.op==='layer');
    assert.deepEqual([layer.target,layer.hosted,layer.x,layer.y,layer.w,layer.h],['map','',0,128,874,492]);
    assert(!('host_token' in layer));
    allowed=false;video.update();
    await wait(()=>services.holds.includes(0));
    assert.deepEqual(services.messages.slice(-2).map(m=>m.op),['drop','status']);
    assert.equal(reason,'');
});

test('Delayed requests consume a fresh presentation once, without background pixel reads',async()=>{
    const page=videoContext();
    let present,reads=0;
    page.document.addEventListener=page.document.removeEventListener=()=>{};
    page.video.requestVideoFrameCallback=fn=>{present=fn;return 42;};
    page.video.cancelVideoFrameCallback=()=>{};
    const canvas=page.document.createElement();
    const context=canvas.getContext(),read=context.getImageData;
    context.getImageData=()=>{reads++;return read();};
    page.document.createElement=()=>({getContext:()=>context});
    const ctx=vm.createContext(Object.assign(page,{setTimeout,clearTimeout}));
    const first=vm.runInContext(captureScript,ctx);
    present();await first;
    present();assert.equal(reads,1);
    const immediate=vm.runInContext(pinnedCall,ctx);
    assert.equal(typeof immediate,'string');
    assert.equal(reads,2);
    const pending=vm.runInContext(pinnedCall,ctx);
    assert.equal(typeof pending.then,'function');
    present();await pending;
    assert.equal(reads,3);
    present();page.video.mediaKeys={};
    assert.equal(vm.runInContext(pinnedCall,ctx),null);
    assert.equal(reads,3);
});

test('Cluster size applies on first frame and live zoom stays inside the same layer',async t=>{
    const services=await clusterServices(null,{cluster:1},{ev:'hello',backend:'id7',targets:'map:640x360',video_zoom:1});
    let parked=true;
    const video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,
        standalone:()=>true,allowed:()=>parked,capture:()=>Buffer.alloc(ATLAS_BYTES),failed:()=>{parked=false;}});
    t.after(()=>{video.stop();return services.close();});
    const wait=async fn=>{
        for(let i=0;i<180;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,10));}
        assert.fail('Timed out waiting for '+fn);
    };
    video.setSize(50);video.update();
    await wait(()=>services.frameCount()>0);
    const layer=services.messages.find(m=>m.op==='layer');
    assert.deepEqual([layer.x,layer.y,layer.w,layer.h],[160,90,320,180]);
    video.cycleZoom();video.cycleZoom();video.cycleZoom();
    parked=false;video.cycleZoom();video.setSize(100);video.update();
    await wait(()=>services.holds.includes(0));
    assert.deepEqual(services.messages.filter(m=>m.op==='video_zoom').map(m=>m.zoom),[125,150,100]);
    assert(!services.messages.some(m=>m.op==='set'));
    assert.equal(video.canZoom,false);
});
