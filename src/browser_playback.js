'use strict';

// Evaluated with the existing foreground media snapshot (about once a second).
// Keep timing local to the player. Never log media URLs or site error text.
module.exports=function playbackIssue(video,playerMode,watchPage){
    function bridgeGap(state,now,immediate){
        // Only seek across a discontinuity with playable data on the far
        // side. Never try to fix an empty network buffer with repeated seeks.
        if(video.readyState>=3||video.mediaKeys||!Number.isFinite(video.duration))return;
        const time=video.currentTime,ranges=video.buffered;
        // A single failed seek must not loop. A later trusted waiting event
        // can be a different gap in the same stream. Require progress in
        // both clocks and a fresh media sample beyond the previous seek.
        if(now<state.retryAfter&&(!immediate||now-state.bridgedAt<2000||
            !(time>=state.bridgedTo+2&&state.time>state.bridgedTo)))return;
        for(let i=1;i<ranges.length;i++){
            const start=ranges.start(i),end=ranges.end(i-1),target=start+0.01;
            if(Math.abs(time-end)>(immediate?0.04:0.1)||start<=time||target-time>(immediate?0.25:0.5)||
                ranges.end(i)-start<(immediate?0.5:0.25))continue;
            const seekable=video.seekable;
            for(let j=0;j<seekable.length;j++){
                if(seekable.start(j)>target||target>=seekable.end(j))continue;
                state.retryAfter=now+30000;state.bridgedAt=now;state.bridgedTo=target;
                video.currentTime=target;
                return true;
            }
        }
    }
    try{
        if(document.hidden||!playerMode&&!watchPage)return '';
        if(watchPage){
            const error=document.querySelector('#movie_player.ytp-error, .ytp-error-content-wrap, ytm-player-error-message-renderer, .ytp-error .ytp-error-content');
            if(error&&error.getClientRects().length&&getComputedStyle(error).visibility==='visible')return 'player';
        }
        if(!(video instanceof HTMLVideoElement)||video.srcObject)return '';
        const timers=document.__beemPlaybackTimers||(document.__beemPlaybackTimers=new WeakMap());
        const time=video.currentTime,now=performance.now();
        const previous=timers.get(video);
        const inactive=video.paused||video.ended||video.seeking||video.playbackRate<=0||!Number.isFinite(time)||time<=0;
        const fresh=previous&&previous.source===video.currentSrc&&now-previous.checked<3500;
        if(previous&&previous.waiting&&(video.error||inactive||!fresh||video.mediaKeys)){
            video.removeEventListener('waiting',previous.waiting);
            previous.waiting=null;
        }
        if(video.error){
            // A plain file player has no streaming library to reconnect it.
            // One resume per source, only after observing active playback.
            // Leave adaptive players, live streams and EME to their owner.
            if(video.error.code===2&&previous&&!previous.reconnected&&!video.mediaKeys&&
                !video.paused&&!video.ended&&!video.seeking&&previous.source===video.currentSrc&&
                previous.direct&&previous.time>0&&now-previous.checked<3500){
                previous.reconnected=true;
                const src=previous.source,at=previous.time;
                const resume=()=>{
                    cleanup();
                    if(!document.hidden&&video.isConnected&&video.currentSrc===src&&!video.mediaKeys&&!video.srcObject&&
                        Number.isFinite(video.duration)&&video.duration>at){
                        video.currentTime=at;
                        video.play().catch(()=>{});
                    }
                };
                const cleanup=()=>{
                    clearTimeout(timeout);video.removeEventListener('loadedmetadata',resume);
                    video.removeEventListener('error',cleanup);
                };
                const timeout=setTimeout(cleanup,8000);
                video.addEventListener('loadedmetadata',resume);
                video.addEventListener('error',cleanup);
                video.load();
                return '';
            }
            return video.error.code===2?'network':video.error.code===3?'decode':'';
        }
        if(inactive){
            if(previous&&(previous.reconnected||previous.retryAfter>now)){previous.checked=-Infinity;previous.direct=false;}
            else timers.delete(video);
            return '';
        }
        if(!fresh){
            const direct=!watchPage&&!video.mediaKeys&&Number.isFinite(video.duration)&&
                /^https:\/\/[^?#]+\.mp4(?:[?#]|$)/i.test(video.currentSrc)&&video.src===video.currentSrc;
            if(direct&&video.preload!=='auto'&&!(navigator.connection&&navigator.connection.saveData))
                video.preload='auto';
            const same=previous&&previous.source===video.currentSrc;
            const state={source:video.currentSrc,time,since:now,checked:now,direct,
                retryAfter:same?previous.retryAfter:0,bridgedAt:same?previous.bridgedAt:0,
                bridgedTo:same?previous.bridgedTo:0,reconnected:!!(same&&previous.reconnected)};
            timers.set(video,state);
            // Chromium already reports the exact moment it runs out of
            // playable data. Act only on a recently observed, active player.
            if(video.addEventListener&&!video.mediaKeys&&Number.isFinite(video.duration)){
                state.waiting=event=>{
                    try{
                        const at=performance.now();
                        if(!event.isTrusted||document.hidden||!video.isConnected||video.paused||video.seeking||
                            video.ended||video.error||video.srcObject||video.playbackRate<=0||video.readyState!==2||
                            video.currentSrc!==state.source||video.currentTime<state.time||at-state.checked>=3500||
                            timers.get(video)!==state||watchPage&&document.querySelector('#movie_player.ad-showing'))return;
                        bridgeGap(state,at,true);
                    }catch(ignore){}
                };
                video.addEventListener('waiting',state.waiting);
            }
            return '';
        }
        const state=previous;
        state.checked=now;
        if(time!==state.time){state.time=time;state.since=now;return '';}
        const stalled=now-state.since;
        // A tiny discontinuity between buffered segments can leave a playing
        // element waiting forever. Only step into data that is already present
        // and seekable. Leave normal buffering, live streams and DRM alone.
        if(stalled>=4000&&bridgeGap(state,now,false))return '';
        return stalled>=12000?'stalled':'';
    }catch(ignore){return '';}
};
