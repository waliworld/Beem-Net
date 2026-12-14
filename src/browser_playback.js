'use strict';

// Evaluated with the existing foreground media snapshot (about once a second).
// Keep timing local to the player. Never log media URLs or site error text.
module.exports=function playbackIssue(video,playerMode,watchPage){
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
        if(video.paused||video.ended||video.seeking||video.playbackRate<=0||!Number.isFinite(time)||time<=0){
            if(previous&&previous.reconnected){previous.checked=0;previous.direct=false;}
            else timers.delete(video);
            return '';
        }
        const state=previous;
        if(!state||state.source!==video.currentSrc||now-state.checked>3500){
            const direct=!watchPage&&!video.mediaKeys&&Number.isFinite(video.duration)&&
                /^https:\/\/[^?#]+\.mp4(?:[?#]|$)/i.test(video.currentSrc)&&video.src===video.currentSrc;
            if(direct&&video.preload!=='auto'&&!(navigator.connection&&navigator.connection.saveData))
                video.preload='auto';
            timers.set(video,{source:video.currentSrc,time,since:now,checked:now,retryAfter:0,direct,
                reconnected:!!(state&&state.source===video.currentSrc&&state.reconnected)});
            return '';
        }
        state.checked=now;
        if(time!==state.time){state.time=time;state.since=now;return '';}
        const stalled=now-state.since;
        // A tiny discontinuity between buffered segments can leave a playing
        // element waiting forever. Only step into data that is already present
        // and seekable. Leave normal buffering, live streams and DRM alone.
        if(stalled>=4000&&now>=state.retryAfter&&video.readyState<3&&!video.mediaKeys&&Number.isFinite(video.duration)){
            const ranges=video.buffered;
            for(let i=1;i<ranges.length;i++){
                const start=ranges.start(i),end=ranges.end(i-1),target=start+0.01;
                if(Math.abs(time-end)>0.1||start<=time||target-time>0.5||ranges.end(i)-start<0.25)continue;
                const seekable=video.seekable;
                for(let j=0;j<seekable.length;j++){
                    if(seekable.start(j)>target||target>=seekable.end(j))continue;
                    state.retryAfter=now+30000;
                    video.currentTime=target;
                    return '';
                }
            }
        }
        return stalled>=12000?'stalled':'';
    }catch(ignore){return '';}
};
