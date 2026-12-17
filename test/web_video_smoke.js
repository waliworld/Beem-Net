'use strict';
// Local synthetic playback, packaged browser and a real Unix frontend socket.
// Compare the same fullscreen H.264 clip with and without the video layer.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),net=require('node:net');
const {execFileSync}=require('node:child_process'),{once,EventEmitter}=require('node:events');
const {setTimeout:wait}=require('node:timers/promises');
const lib=process.env.MGU_BROWSER_BACKEND;
const Browser=require(lib+'/browser_session'),Client=require('../src/browser_client');
const Channel=require(lib+'/ipc_protocol'),FrameDelta=require(lib+'/frame_delta');
const WebVideo=require(lib+'/web_video'),{createSurface}=require(lib+'/movie_surface');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'beem-video-'));
const socketPath=tmp+'/browser.sock',server=net.createServer();
const layer=new WebVideo(process.getuid(),()=>{});
const gate={check:()=>({allowed:true})};
let owner,reader,frames=0,regular=0,bytes=0,surface;
const client=Object.assign(Object.create(Client.prototype),{gate,generation:1});
EventEmitter.call(client);
client.on('frame',()=>{regular++;frames++;});
const sender=FrameDelta.sender({owner:()=>owner,generation:()=>1,allowed:()=>true,reuseBuffers:true});
let minimized=false;
const b=new Browser({binary:process.env.MGU_BROWSER_BINARY,gate,profileRoot:tmp+'/profiles',
    viewport:{width:960,height:288},frameReady:()=>!minimized&&sender.canSend(),frameHeld:()=>minimized,
    videoOutput:jpeg=>{if(!layer.write(jpeg))return false;frames++;return true;}});
b.on('frame',frame=>sender.send(frame));
const evaluate=async expression=>{
    const r=await b.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    assert(!r.exceptionDetails,JSON.stringify(r.exceptionDetails));return r.result.value;
};
async function sample(){
    const stats=(await b.pipe.send('SystemInfo.getProcessInfo')).processInfo;
    const cpu=process.cpuUsage();
    return {time:performance.now(),chrome:stats.reduce((s,p)=>s+p.cpuTime,0),node:(cpu.user+cpu.system)/1e6,
        frames,bytes,regular};
}
(async()=>{try{
    const movie=tmp+'/clip.mp4';
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=1280x720:rate=30','-t','5','-threads','2',
        '-c:v','libx264','-preset','veryfast','-b:v','2200k','-pix_fmt','yuv420p','-movflags','faststart',movie]);
    server.listen(socketPath);await once(server,'listening');
    const connected=once(server,'connection');
    reader=net.createConnection(socketPath);
    const socket=(await connected)[0];
    owner=new Channel(socket);owner.frameProtocol=2;owner.frameRects=true;
    socket.on('drain',()=>b.frontendDrained());
    reader.on('data',data=>{bytes+=data.length;});
    new Channel(reader).on('frame',data=>client.frame(data));
    await b.start('');
    const src=fs.readFileSync(movie).toString('base64');
    await evaluate('document.body.innerHTML="<video id=v loop muted controls></video>";v.src="data:video/mp4;base64,'+src+'";v.play().then(()=>v.requestFullscreen()).then(()=>true)');
    for(let i=0;i<40&&!JSON.parse(b.lastMedia||'{}').videoLayer;i++){await b.inspectMedia();await wait(100);}
    assert(JSON.parse(b.lastMedia).videoLayer,'ordinary fullscreen video is eligible');
    for(const enabled of [false,true,true,false]){
        if(enabled&&!layer.active){surface=createSurface();layer.open(surface.token);}
        if(!enabled&&layer.active){layer.close();sender.reset();b.restorePageImage();}
        await wait(650);
        const a=await sample();await wait(5000);const z=await sample();
        const rate=k=>(z[k]-a[k])*1000/(z.time-a.time);
        console.log({enabled,fps:rate('frames'),imageMBps:rate('bytes')/1e6,backendAndClientCPU:rate('node'),browserCPU:rate('chrome')});
        assert(rate('frames')>12);
        if(enabled){
            assert.equal(z.regular,a.regular);
            assert.equal(z.bytes,a.bytes);
            const file=fs.readFileSync(surface.path);
            assert.equal(file.readUInt32LE(0),0x4656474d);
            assert(file.readUInt32LE(16)>30);
            assert.equal(file.readUInt32LE(32),1);
        }else assert(z.bytes>a.bytes);
    }
    const child=b.child;
    minimized=true;b.syncMediaWatch(true);await wait(250);
    assert(!b.mediaWatch&&!b.fileBroker.timer,'Silent minimized tabs should not scan the page or disk');
    const before=frames,decoded=b.performance.frames,time=await evaluate('v.currentTime');
    await wait(1600);
    const progress=(await evaluate('v.currentTime')-time+5)%5;
    assert(progress>0.8&&progress<3,'The video clock should advance while minimized');
    assert.equal(frames,before);assert.equal(b.performance.frames,decoded);
    assert(!b.frameTimer,'A minimized page needs no center retry timer');
    minimized=false;b.syncMediaWatch(false);assert(b.mediaWatch);b.frontendDrained(true);await wait(600);
    assert(b.child===child&&frames>before,'Restore resumes the original player');
    console.log('Minimized playback advanced',progress.toFixed(2),'seconds with no center decodes. Original browser resumed.');
    await evaluate('v.pause();true');
    await wait(1200);
    assert(!JSON.parse(b.lastMedia).videoLayer);
    b.stop('Exit');await b.closing;
    assert(!b.child&&!b.watch&&!b.mediaWatch&&!b.frameTimer&&!b.pendingFrame&&!b.cookieTimer);
    assert(child.exitCode!==null||child.signalCode,'Chromium must have exited');
    console.log('Chromium exited. No browser, media, frame or cookie timers remain.');
}finally{
    layer.close();if(surface)surface.remove();
    if(reader)reader.destroy();if(owner)owner.socket.destroy();server.close();
    b.destroy();await b.closing;fs.rmSync(tmp,{recursive:true,force:true});
}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
