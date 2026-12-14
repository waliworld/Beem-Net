'use strict';

const {URL}=require('url');
const WIDTH=320,HEIGHT=180,FPS=60;
const ATLAS_BYTES=WIDTH*HEIGHT*3/2;

function youtubeVideoURL(value){
    try{
        const url=new URL(value);
        // Tablet mode may redirect the same watch page to the mobile origin.
        return (url.origin==='https://www.youtube.com'||url.origin==='https://m.youtube.com')&&
            url.pathname==='/watch'&&!!url.searchParams.get('v');
    }catch(error){return false;}
}

// cluster-render takes the Y plane followed by U and V side by side. The
// webcam, page chrome and other tabs never take part in this capture.
function videoAtlas(pixels,width,height,atlas){
    const chroma=width*height,half=width/2;
    for(let y=0;y<height;y+=2){
        for(let x=0;x<width;x+=2){
            const i=y*width+x;
            let u=0,v=0;
            for(let sample=0;sample<4;sample++){
                const p=i+(sample>>1)*width+(sample&1);
                const r=pixels[p*4],g=pixels[p*4+1],b=pixels[p*4+2];
                atlas[p]=16+((66*r+129*g+25*b+128)>>8);
                u+=-38*r-74*g+112*b;
                v+=112*r-94*g-18*b;
            }
            const at=chroma+(y/2)*width+x/2;
            atlas[at]=128+((u+512)>>10);
            atlas[at+half]=128+((v+512)>>10);
        }
    }
}

const captureCall='globalThis.__beemClusterCapture()';
const pinnedCall='globalThis.__beemClusterCapture(true)';
const captureScript=`(globalThis.__beemClusterCapture||(globalThis.__beemClusterCapture=(()=>{
    const width=${WIDTH},height=${HEIGHT},pack=${videoAtlas.toString()};
    let ctx=null,atlas=null,source=null,watch='',lastHiddenFrame=-1;
    const eligible=(waiting,pinned)=>{
        if(!(${youtubeVideoURL.toString()})(location.href))return null;
        const fullscreen=document.fullscreenElement;
        // Only an already captured element can follow the user out of
        // fullscreen. Never search the rest of the page for a replacement.
        if(pinned?(!source||new URL(location.href).searchParams.get('v')!==watch):!fullscreen)return null;
        const video=pinned?source:fullscreen instanceof HTMLVideoElement?fullscreen:
            fullscreen.querySelector('video.html5-main-video')||fullscreen.querySelector('video');
        if(!(video instanceof HTMLVideoElement)||video.ownerDocument!==document||!video.isConnected||
            video.paused||video.ended||video.error||video.mediaKeys||video.srcObject||
            !video.videoWidth||!video.videoHeight||
            (video.seeking||video.readyState<2)&&!(waiting&&video.requestVideoFrameCallback))return null;
        return video;
    };
    function capture(video){
        if(!ctx){
            const canvas=document.createElement('canvas');
            canvas.width=width;canvas.height=height;
            ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
            if(!ctx)return null;
        }
        if(!atlas)atlas=new Uint8Array(${ATLAS_BYTES});
        const scale=Math.min(width/video.videoWidth,height/video.videoHeight);
        const w=video.videoWidth*scale,h=video.videoHeight*scale;
        try{
            // Clear the bars in case the player changed aspect ratio.
            ctx.clearRect(0,0,width,height);
            ctx.drawImage(video,(width-w)/2,(height-h)/2,w,h);
            const pixels=ctx.getImageData(0,0,width,height).data;
            pack(pixels,width,height,atlas);
            if(source!==video){
                source=video;
                watch=new URL(location.href).searchParams.get('v');
            }
            if(atlas.toBase64)return atlas.toBase64();
            let bytes='';
            for(let i=0;i<atlas.length;i+=8192)bytes+=String.fromCharCode.apply(null,atlas.subarray(i,i+8192));
            return btoa(bytes);
        }catch(error){
            // A failed readback can leave the canvas tainted for later videos.
            ctx=null;
            return null;
        }
    }
    // Follow actual video presentation. A 24/30 fps clip should not be
    // converted to YUV and sent over both sockets 60 times a second.
    return pinned=>{
        // A short rebuffer can temporarily leave only metadata. Give Chromium
        // one presentation callback inside the renderer's 500 ms deadline.
        // Never read or repeat the previous picture while waiting.
        if(!pinned)source=null;
        const video=eligible(true,pinned);
        if(!video)return null;
        // Chromium can suspend presentation callbacks in a background tab.
        // Poll only the bound video while the renderer is requesting frames.
        if(pinned&&document.hidden){
            if(video.seeking||video.readyState<2)return 'waiting';
            const frame=video.getVideoPlaybackQuality?video.getVideoPlaybackQuality().totalVideoFrames:video.currentTime;
            if(frame===lastHiddenFrame)return 'waiting';
            lastHiddenFrame=frame;
            return capture(video);
        }
        lastHiddenFrame=-1;
        if(!video.requestVideoFrameCallback)return capture(video);
        return new Promise(resolve=>{
            // A tab switch can suspend both this pending callback and its
            // timer. Finish the handoff on visibilitychange before that.
            const switched=()=>{
                if(!document.hidden)return;
                video.cancelVideoFrameCallback(id);
                finish(eligible(false,pinned)===video?capture(video):null);
            };
            const finish=result=>{
                clearTimeout(timer);
                if(pinned)document.removeEventListener('visibilitychange',switched);
                resolve(result);
            };
            // During a segment change Chromium may signal a final old frame
            // while seeking. Wait for fresh pixels within the same deadline.
            const present=()=>{
                if((video.seeking||video.readyState<2)&&eligible(true,pinned)===video){
                    id=video.requestVideoFrameCallback(present);return;
                }
                finish(eligible(false,pinned)===video?capture(video):null);
            };
            let id=video.requestVideoFrameCallback(present);
            const timer=setTimeout(()=>{video.cancelVideoFrameCallback(id);finish(null);},420);
            if(pinned)document.addEventListener('visibilitychange',switched);
        });
    };
})()))()`;

module.exports={WIDTH,HEIGHT,FPS,ATLAS_BYTES,captureScript,captureCall,pinnedCall,youtubeVideoURL};
