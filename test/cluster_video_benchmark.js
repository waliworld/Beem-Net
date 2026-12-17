'use strict';
// Local, synthetic video only. Count changed pictures at a mock renderer,
// including the real browser and both Unix socket hops. No vehicle required.
const assert=require('node:assert/strict');
const fs=require('node:fs'),net=require('node:net'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {once}=require('node:events'),{setTimeout:delay}=require('node:timers/promises');
const backend=process.env.MGU_BROWSER_BACKEND||path.resolve(__dirname,'../src');
const Browser=require(backend+'/browser_session'),Client=require('../src/browser_client');
const Channel=require(backend+'/ipc_protocol'),FrameDelta=require(backend+'/frame_delta');
const ClusterVideo=require('../src/cluster_video'),servicesFixture=require('./fixtures/cluster_services');
const {ATLAS_BYTES}=require('../src/cluster_video_source');

async function run(rate,standalone,id8=false){
    // Inject transport delay only during sampling, after the source is pinned.
    const lag=Number(process.env.MGU_CLUSTER_DELAY_MS)||0;
    let sampling=false;
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'cluster-pacing-'));
    const movie=path.join(root,'fixture.mp4'),address='https://'+(standalone?'m':'www')+'.youtube.com/watch?v=beem-fixture';
    const socketPath=path.join(root,'browser.sock');
    const gate={check:()=>({allowed:true})};
    let owner,generation=0,client,video,timer,selected=true,received=0,changes=0,previous,center=0,failed=false;
    const mapStatus=id8?{cluster:1,target:'map',map_window:{x:0,y:0,w:874,h:749}}:standalone
        ?{cluster:1,target:'panel',upper_panel:1,cluster_layout:0,map_window:{x:228,y:0,w:1464,h:646}}
        :{cluster:1,target:'panel',hosted:1,map_window:{x:100,y:80,w:640,h:400}};
    const services=await servicesFixture(pixels=>{
        assert.equal(pixels.length,ATLAS_BYTES);
        received++;
        if(!previous||!previous.equals(pixels))changes++;
        previous=pixels;
    },mapStatus,id8?{ev:'hello',backend:'id8',targets:'map:874x749,hud:353x203,guide:702x213,widget:2240x896'}:null);
    let sourceTab,hidden=false,visible=true,covered=false;
    const sender=FrameDelta.sender({owner:()=>owner,generation:()=>generation,allowed:()=>!hidden,reuseBuffers:true});
    const browser=new Browser({binary:process.env.MGU_BROWSER_BINARY||'/usr/bin/chromium',
        profileRoot:path.join(root,'profiles'),gate,viewport:{width:768,height:id8?204:250},
        frameReady:()=>!covered&&sender.canSend(),frameHeld:()=>covered||hidden,
        keepFrameCurrent:()=>covered&&!hidden});
    browser.on('frame',frame=>sender.send(frame));
    const server=net.createServer(socket=>{
        const channel=owner=new Channel(socket);
        socket.on('drain',()=>browser.frontendDrained());
        channel.on('json',async message=>{
            if(message.op==='state'){
                generation=message.generation;channel.frameProtocol=message.frames;channel.frameRects=message.frameRects;
                if(covered!==!!message.holdFrames){
                    covered=!!message.holdFrames;
                    if(!covered)browser.frontendDrained();
                }
                if(message.clusterOnly)assert(browser.hasClusterSource(message.clusterOnly));
                if(hidden!==!!message.clusterOnly){
                    hidden=!!message.clusterOnly;sender.reset();
                    if(!hidden)browser.frontendDrained();
                }
                return;
            }
            if(message.op==='keyframe'){sender.reset();return;}
            assert.equal(message.op,'clusterVideoFrame');
            try{channel.clusterReply(message,await browser.clusterVideoFrame(message.sourceTab));}
            catch(error){channel.json({id:message.id,error:error.message});}
        });
        channel.json({event:'ready'});
    });
    const until=async predicate=>{
        const end=performance.now()+4000;
        while(!await predicate()){if(performance.now()>end)throw Error('Timed out: '+predicate);await delay(10);}
    };
    try{
        // Exercise a real MSE discontinuity on the hosted map, keeping the
        // other scenarios on their original continuous looping file.
        const fragmented=!standalone;
        const flags=fragmented?['-profile:v','baseline','-movflags','frag_keyframe+empty_moov+default_base_moof']:[];
        execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=640x360:rate='+rate,'-t',fragmented?'3':'8',
            '-threads','2','-c:v','libx264','-pix_fmt','yuv420p',...flags,movie]);
        const clip=fs.readFileSync(movie).toString('base64');
        const player=fragmented?`<video muted controls></video><script>
            const v=document.querySelector('video'),ms=new MediaSource();
            v.src=URL.createObjectURL(ms);
            ms.onsourceopen=async()=>{
                const buf=ms.addSourceBuffer('video/mp4; codecs="avc1.42C01E"');
                const bytes=Uint8Array.from(atob('${clip}'),c=>c.charCodeAt(0));
                for(const t of [0,3.18,6.36,9.36,12.36]){
                    buf.timestampOffset=t;
                    await new Promise(r=>{buf.onupdateend=r;buf.appendBuffer(bytes);});
                }
                ms.duration=15.36;
                window.bufferedGap=v.buffered.start(1)-v.buffered.end(0);
            };
        </script>`:'<video loop muted controls src="data:video/mp4;base64,'+clip+'"></video>';
        const html=Buffer.from('<style>body{margin:0}</style>'+player).toString('base64');
        const original=browser.event.bind(browser);
        browser.event=event=>{
            if(event.method==='Fetch.requestPaused'&&event.params.request.url===address){
                browser.pipe.send('Fetch.fulfillRequest',{requestId:event.params.requestId,responseCode:200,
                    responseHeaders:[{name:'Content-Type',value:'text/html; charset=utf-8'}],body:html},event.sessionId);
            }else original(event);
        };
        server.listen(socketPath);await once(server,'listening');
        client=new Client({socketPath,gate:{check:()=>({allowed:visible})}});
        client.on('frame',()=>center++);
        await once(client,'ready');
        await browser.start('');
        await browser.send('Fetch.enable',{patterns:[{urlPattern:address}]});
        await browser.send('Page.navigate',{url:address});
        await until(async()=>(await browser.send('Runtime.evaluate',{expression:'document.querySelector("video")?.readyState>=2'})).result.value);
        if(fragmented)await until(async()=>(await browser.send('Runtime.evaluate',{expression:'Math.abs(window.bufferedGap-0.18)<0.001'})).result.value);
        await browser.mediaAction('play');
        await browser.mediaAction('fullscreen');
        video=new ClusterVideo({socketPath:services.socketPath,controlPath:services.controlPath,followMaps:()=>true,
            allowed:()=>selected,failed:()=>{failed=true;selected=false;},
            capture:async()=>{
                if(sampling&&lag)await delay(lag);
                return client.clusterVideoFrame(sourceTab);
            }});
        timer=setInterval(()=>video.update(),100);
        await until(()=>video.targets);
        if(!standalone)services.host();
        await until(()=>changes>=5);
        sourceTab=browser.activeTab;
        await delay(400);
        received=changes=center=0;
        sampling=true;
        const start=performance.now();
        const soak=Number(process.env.MGU_CLUSTER_SOAK_SECONDS)||0;
        if(soak){
            const deadline=start+soak*1000;
            while(performance.now()<deadline){
                const before=changes,previousCenter=center;
                await delay(5000);
                assert(changes>before&&center>previousCenter&&!failed,'Both outputs must keep advancing throughout playback');
                assert(!services.holds.includes(0),'Navigation should not take over during continuous playback');
            }
        }else await delay(fragmented?7200:4000);
        const seconds=(performance.now()-start)/1000;
        sampling=false;
        console.log({rate,lag,standalone,id8,codec:browser.performance.codec,received,changes,
            distinctFps:+(changes/seconds).toFixed(2),centerFps:+(center/seconds).toFixed(2)});
        assert(changes>0&&center>0&&!failed);
        if(fragmented){
            const time=await browser.send('Runtime.evaluate',{expression:'document.querySelector("video").currentTime'});
            assert(time.result.value>6.36&&!services.holds.includes(0),'Cross both buffered gaps without dropping the Maps hold');
        }
        const layer=services.messages.find(message=>message.op==='layer');
        assert.equal(layer.target,id8?'map':'panel');
        assert.equal(layer.hosted,standalone?'':'map');
        assert(layer.y+layer.h<=(id8?749:646));
        client.setFrameHold(true);
        await until(()=>covered);
        await delay(100);
        const menuStart=changes,menuFrames=center,decoded=browser.performance.frames;
        await delay(1200);
        assert(changes>menuStart+5&&!failed,'A center menu must not interrupt cluster video');
        assert.equal(center,menuFrames);assert.equal(browser.performance.frames,decoded);
        assert(!browser.frameTimer,'No center polling while the menu covers the video');
        console.log('Cluster pictures while covered:',changes-menuStart,'center decodes:',browser.performance.frames-decoded);
        client.setFrameHold(false);
        await until(()=>!covered&&center>menuFrames+2);
        await browser.mediaAction('exit');
        const inline=changes;
        await until(()=>changes>=inline+5);
        client.setClusterOnly(sourceTab);
        visible=false;client.state();
        await until(()=>hidden);
        const background=changes,shown=center;
        await assert.rejects(client.request('back'),'A hidden browser cannot accept input');
        await assert.rejects(client.clusterVideoFrame('wrong-tab'),'Background capture cannot change source');
        const hiddenEnd=performance.now()+(Number(process.env.MGU_CLUSTER_BACKGROUND_SECONDS)||1.2)*1000;
        do{
            const before=changes;
            await delay(1200);
            assert(changes>before+5&&!failed&&!services.holds.includes(0),'Background pictures must continue');
        }while(performance.now()<hiddenEnd);
        console.log('Changed background pictures:',changes-background);
        assert(changes>background+5&&center===shown,'Hidden center must stop receiving pixels while the cluster advances');
        visible=true;client.setClusterOnly(null);
        await until(()=>!hidden&&center>shown);
        await browser.newTab('');
        const other=changes;
        await delay(1500);
        assert(changes>other+5,'The original video must keep advancing behind another page');
        assert(!services.holds.includes(0),'Fullscreen exit, hiding and tab switches must keep the same Maps handoff');
        await browser.selectTab(sourceTab);
        await browser.mediaAction('pause');
        await until(()=>services.holds.includes(0));
        assert(services.messages.some(m=>m.op==='drop'));
        selected=false;
        await browser.send('Runtime.evaluate',{expression:`document.body.innerHTML=
            '<div id="movie_player" class="ytp-error"><div class="ytp-error-content">Simulated player error</div></div>'`});
        await until(async()=>{
            await browser.inspectMedia();
            return JSON.parse(browser.lastMedia||'{}').issue==='player';
        });
    }finally{
        selected=false;clearInterval(timer);
        if(video)video.stop();
        if(client)client.destroy();
        server.close();browser.destroy();await browser.closing;await services.close();
        fs.rmSync(root,{recursive:true,force:true});
    }
}
(async()=>{
    if(Number(process.env.MGU_CLUSTER_DELAY_MS)>0||Number(process.env.MGU_CLUSTER_SOAK_SECONDS)>0||Number(process.env.MGU_CLUSTER_BACKGROUND_SECONDS)>0)return run(30,true);
    await run(30,false);await run(60,true);await run(30,true,true);
})().catch(e=>{console.error(e);process.exitCode=1;});
