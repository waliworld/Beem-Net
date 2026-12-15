'use strict';
// Desktop only. Run from a checkout with Node 18+ and open the loopback URL.
// The head unit never receives the emulator, APK, audio or desktop controls.
const http=require('node:http'),net=require('node:net');
const {WIDTH,HEIGHT,ATLAS_BYTES,videoAtlas}=require('../src/cluster_video_source');

function desktop(width,height,pack){
    const status=document.querySelector('output'),code=document.querySelector('input');
    const video=document.querySelector('video'),canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
    const picture=new Uint8Array(width*height*3/2);
    const start=document.querySelector('#start'),stop=document.querySelector('#stop');
    let session;
    function finish(message){
        const old=session;
        session=null;
        if(old){
            clearTimeout(old.timer);
            old.controller.abort();
            if(old.stream)old.stream.getTracks().forEach(track=>track.stop());
        }
        video.srcObject=null;
        start.disabled=false;stop.disabled=true;code.disabled=false;
        status.textContent=message;
    }
    async function send(s){
        if(session!==s)return;
        try{
            const w=video.videoWidth,h=video.videoHeight;
            if(!w||!h||s.track.readyState!=='live'||s.track.muted)return finish('Capture interrupted.');
            const scale=Math.min(width/w,height/h);
            ctx.fillStyle='black';ctx.fillRect(0,0,width,height);
            ctx.drawImage(video,(width-w*scale)/2,(height-h*scale)/2,w*scale,h*scale);
            pack(ctx.getImageData(0,0,width,height).data,width,height,picture);
            const response=await fetch('/frame',{method:'POST',body:picture,signal:s.controller.signal,
                headers:{'X-Preview-Key':s.key,'Content-Type':'application/octet-stream'}});
            if(session!==s)return;
            if(response.status!==204)return finish('Preview unavailable. Check Park, the private network and the code.');
            status.textContent='Sending pictures. Check MGU Maps for display status.';
            // One in flight, no backlog when Wi-Fi is busy.
            s.timer=setTimeout(()=>send(s),100);
        }catch(error){if(session===s)finish('Connection lost. Start a new preview.');}
    }
    start.onclick=async()=>{
        const key=code.value.replace(/\s/g,'').toLowerCase();
        if(!/^[0-9a-f]{20}$/.test(key)){status.textContent='Enter the five groups shown on iDrive.';return;}
        const s=session={key,controller:new AbortController()};
        start.disabled=true;code.disabled=true;stop.disabled=false;
        try{
            const stream=await navigator.mediaDevices.getDisplayMedia({
                video:{displaySurface:'browser',frameRate:{max:10}},audio:false,
                monitorTypeSurfaces:'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude'
            });
            if(s!==session){stream.getTracks().forEach(t=>t.stop());return;}
            s.stream=stream;
            s.track=stream.getVideoTracks()[0];
            if(s.track.getSettings().displaySurface!=='browser')return finish('Select a browser tab only.');
            s.track.onended=s.track.onmute=()=>{if(session===s)finish('Sharing stopped.');};
            video.srcObject=stream;
            await video.play();
            await send(s);
        }catch(error){if(session===s)finish('Could not share a tab. Check browser permissions.');}
    };
    stop.onclick=()=>finish('Sharing stopped.');
    window.addEventListener('pagehide',stop.onclick);
}

function page(){
    return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Beem-Net · Parked preview</title>
<style>
body{color:#eef4ff;background:#0b131f;font:18px/1.5 system-ui;max-width:38rem;margin:5vh auto;padding:1rem}
h1{margin:.4em 0;font-size:2rem}p,output{color:#bfccda}a{color:#82c8ff}
input,button{font:inherit;border:1px solid #487599;border-radius:.55rem;padding:.65rem .9rem;color:inherit;background:#142439}
input{width:100%;box-sizing:border-box;display:block;margin:.4rem 0 1rem;letter-spacing:.1em}
button{cursor:pointer}#start{background:#135c9f}button:disabled{opacity:.5;cursor:default}
video{display:block;width:100%;aspect-ratio:16/9;background:black;margin:1rem 0;border-radius:.7rem}
</style><main>BEEM-NET &nbsp; / &nbsp; PARK ONLY<h1>Share a tab with the cluster</h1>
<p>Open a test page or <a href="https://wasmdroid.dev/" target="_blank" rel="noopener noreferrer">WasmDroid</a> in another tab. Keep this window visible. Only share content you can display on the cluster.</p>
<p>On iDrive open Control with phone and choose PC tab. Use a trusted private network. Pictures and the preview code travel over unencrypted HTTP.</p>
<label>Preview code<input autocomplete="off" spellcheck="false" maxlength="32" placeholder="0000 0000 0000 0000 0000"></label>
<button id="start">Choose a tab</button> <button id="stop" disabled>Stop sharing</button>
<video muted playsinline></video><output aria-live="polite">Waiting for a tab. No audio is sent.</output></main>
<script>(${desktop.toString()})(${WIDTH},${HEIGHT},${videoAtlas.toString()})</script></html>`;
}

function createRelay(address,port=39123){
    if(!net.isIPv4(address)||!/^(127\.0\.0\.1$|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
        throw Error('Use the private IPv4 address shown in Beem-Net.');
    const agent=new http.Agent({keepAlive:true,maxSockets:1});
    let busy=false;
    const relay=http.createServer((req,res)=>{
        const host='127.0.0.1:'+relay.address().port;
        res.setHeader('Cache-Control','no-store');
        res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; media-src blob:; frame-ancestors 'none'; base-uri 'none'");
        const reply=status=>{res.writeHead(status);res.end();};
        if(req.headers.host!==host)return reply(403);
        if(req.method==='GET'&&req.url==='/'){
            res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(page());
        }
        const key=req.headers['x-preview-key'];
        if(req.headers.origin!=='http://'+host||req.url!=='/frame'||req.method!=='POST'||
            !/^[0-9a-f]{20}$/.test(key)||Number(req.headers['content-length'])!==ATLAS_BYTES)return reply(403);
        if(busy)return reply(429);
        busy=true;
        const target=http.request({host:address,port,agent,path:'/api/preview',method:'POST',
            headers:{'Content-Type':'application/octet-stream','Content-Length':ATLAS_BYTES,'X-Preview-Key':key}});
        let done=false;
        const finish=status=>{
            if(done)return;
            done=true;busy=false;clearTimeout(timer);
            if(!res.destroyed)reply(status);
        };
        const timer=setTimeout(()=>target.destroy(Error('Timeout')),900);
        target.on('error',()=>finish(502));
        target.on('response',r=>{r.resume();finish(r.statusCode===204?204:502);});
        res.on('close',()=>{if(!done)target.destroy(Error('Stopped'));});
        req.pipe(target);
    });
    relay.on('close',()=>agent.destroy());
    return relay;
}
module.exports={createRelay};
if(require.main===module){
    const relay=createRelay(process.argv[2]);
    relay.listen(0,'127.0.0.1',()=>console.log('Open http://127.0.0.1:'+relay.address().port+'/ in desktop Chrome or Edge.'));
}
