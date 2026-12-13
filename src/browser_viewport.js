'use strict';
// Native browser zoom keeps layout, OOPIF hit testing and raster resolution in
// Chromium's own zoom machinery. The fixed internal target is never exposed by
// IPC, included in the user's tabs, or given page-controlled code/addresses.
const SETTINGS='chrome://settings/appearance';
const LAYOUT='({width:innerWidth,height:innerHeight,dpr:devicePixelRatio})';
const WORLD='mgu-browser-viewport';
function current(view){const v=view||{width:960,height:540};return {width:v.width,height:v.height,pixelWidth:v.pixelWidth||v.width,pixelHeight:v.pixelHeight||v.height,zoom:v.zoom||100};}
function validSize(width,height,zoom,tablet){
    // A Sharp 1280px picture at 150% tablet zoom needs 200% native zoom.
    return Number.isInteger(width)&&width>=640&&width<=1280&&Number.isInteger(height)&&height>=200&&height<=720&&
        Number.isInteger(zoom)&&zoom>=30&&zoom<=(tablet?200:150);
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,15));
function liveSession(browser,session){return !browser.tabs||browser.tabs.some(tab=>tab.session===session&&tab.detachedSession!==session);}
function contextCurrent(browser,context){return !!(context&&browser.pipe===context.pipe&&!context.pipe.closed&&browser.epoch===context.epoch&&browser.session===context.session&&browser.target===context.target&&browser.pageGeneration===context.view&&liveSession(browser,context.session)&&browser.gate.check().allowed);}
function alreadyApplied(browser,context){const applied=browser.nativeViewportApplied;return applied&&applied.epoch===context.epoch&&applied.session===context.session&&applied.view===context.view;}
function fits(value,width,height,zoom){return Math.abs(value.width-width*100/zoom)<1.01&&Math.abs(value.height-height*100/zoom)<1.01&&Math.abs(value.dpr-zoom/100)<0.000001;}
function screencastOptions(browser,width){return {format:browser.performance&&browser.performance.codec==='jpeg-native'?'jpeg':'png',quality:62,maxWidth:width||1280,maxHeight:720,everyNthFrame:1};}
function armReapply(browser,state){
    if(browser.nativeViewportReapply!==state||state.timer||state.work||!state.pending)return;
    state.timer=setTimeout(()=>{
        state.timer=null;const context=state.pending;state.pending=null;
        if(browser.nativeViewportReapply!==state)return;
        if(!contextCurrent(browser,context)||alreadyApplied(browser,context)){browser.nativeViewportReapply=null;return;}
        state.work=true;
        // Resolve dimensions inside the input queue, after any explicit user
        // zoom/resize already queued ahead of this automatic reapplication.
        const work=module.exports.resize.call(browser,null,null,null,true);
        const finish=()=>{state.work=false;if(browser.nativeViewportReapply!==state)return;if(state.pending)armReapply(browser,state);else browser.nativeViewportReapply=null;};
        work.then(()=>{
            if(browser.nativeViewportReapply===state&&contextCurrent(browser,context)){
                browser.nativeViewportApplied={epoch:context.epoch,session:context.session,view:context.view};
                if(state.pending&&alreadyApplied(browser,state.pending))state.pending=null;
            }
            finish();
        },error=>{if(contextCurrent(browser,context))browser.emit('diagnostic','Browserdarstellung nach Navigation noch nicht bereit');finish();});
    },16);
}
async function nativeZoom(pipe,factor,check){
    let target;
    const send=async(method,params,session)=>{check();const result=await pipe.send(method,params,session,1500);check();return result;};
    try{
        check();const created=await pipe.send('Target.createTarget',{url:SETTINGS,background:true},null,1500);target=created.targetId;check();
        const attached=await send('Target.attachToTarget',{targetId:target,flatten:true}),session=attached.sessionId;await send('Runtime.enable',{},session);
        const deadline=Date.now()+1500;let ready=false;
        while(Date.now()<deadline){
            try{const result=await send('Runtime.evaluate',{expression:'!!(window.chrome&&chrome.settingsPrivate&&chrome.settingsPrivate.setDefaultZoom)',returnByValue:true},session);ready=!!(result.result&&result.result.value);}
            catch(error){check();if(!/Cannot find default execution context|Execution context was destroyed|Cannot find context/.test(error.message))throw error;}
            if(ready)break;await pause();
        }
        if(!ready)throw Error('Native Browserzoom ist nicht verfuegbar');
        const result=await send('Runtime.evaluate',{expression:'chrome.settingsPrivate.setDefaultZoom('+factor+');true',returnByValue:true},session);
        if(result.exceptionDetails||!result.result||result.result.value!==true)throw Error('Native Browserzoom konnte nicht gesetzt werden');
    }finally{if(target&&!pipe.closed)await pipe.send('Target.closeTarget',{targetId:target},null,1500).catch(()=>{});}
}
module.exports={
    screencastOptions,validSize,
    scheduleReapply(){
        if(!this.pipe||!this.session||!this.gate.check().allowed)return;
        const context={pipe:this.pipe,epoch:this.epoch,session:this.session,target:this.target,view:this.pageGeneration};
        if(alreadyApplied(this,context))return;
        const state=this.nativeViewportReapply||(this.nativeViewportReapply={timer:null,work:false,pending:null});
        state.pending=context;
        if(state.timer){clearTimeout(state.timer);state.timer=null;}armReapply(this,state);
    },
    cancelReapply(){this.nativeViewportApplied=null;const state=this.nativeViewportReapply;if(!state)return;clearTimeout(state.timer);state.timer=null;state.pending=null;this.nativeViewportReapply=null;},
    inputParams(view,method,params){
        if(!params||method!=='Input.dispatchMouseEvent'||params.type!=='mouseWheel')return params;
        const scale=(view&&view.zoom||100)/100;if(scale===1)return params;
        // Native CDP pointer positions are CSS pixels. Wheel distances are
        // device-independent pixels, so convert only their distances.
        return Object.assign({},params,{deltaX:params.deltaX*scale,deltaY:params.deltaY*scale});
    },
    resize(pixelWidth,pixelHeight,zoom,reapply,capture){
        try{
            this.requireAllowed();if(!reapply){if(zoom===undefined)zoom=100;
            if(!validSize(pixelWidth,pixelHeight,zoom,this.tablet))throw Error('Ungueltige Browsergroesse');
            if(capture!==undefined&&[640,768,1280].indexOf(capture)<0)throw Error('Ungueltige Bildgroesse');}
        }catch(error){return Promise.reject(error);}
        const pipe=this.pipe,session=this.session,epoch=this.epoch,view=this.pageGeneration;
        const valid=()=>this.pipe===pipe&&!pipe.closed&&this.session===session&&this.epoch===epoch&&this.pageGeneration===view&&liveSession(this,session);
        const check=()=>{this.requireAllowed();if(!pipe||!session||!valid())throw Error('Webseite wurde gewechselt');};
        const send=async(method,params)=>{check();const result=await pipe.send(method,params,session,1500);check();return result;};
        const run=async()=>{
            if(reapply){const requested=current(this.viewport);pixelWidth=requested.pixelWidth;pixelHeight=requested.pixelHeight;zoom=requested.zoom;}
            check();const previous=current(this.viewport),factor=zoom/100,previousCapture=this.captureWidth||1280,wantedCapture=capture||previousCapture;
            let changedZoom=false,applied=false;
            const start=width=>send('Page.startScreencast',screencastOptions(this,width))
                .catch(error=>{check();if(!/Screencast is already active/i.test(error.message))throw error;});
            const world=async()=>{const cached=this.nativeViewportContext;if(cached&&cached.epoch===epoch&&cached.session===session&&cached.view===view&&cached.frames===(this.inputFrameGeneration||0))return cached.id;const tree=await send('Page.getFrameTree',{});if(!tree.frameTree||!tree.frameTree.frame)throw Error('Browserrahmen fehlt');const created=await send('Page.createIsolatedWorld',{frameId:tree.frameTree.frame.id,worldName:WORLD});this.nativeViewportContext={epoch,session,view,frames:this.inputFrameGeneration||0,id:created.executionContextId};return created.executionContextId;};
            const read=async()=>{const deadline=Date.now()+1500;for(;;){try{const result=await send('Runtime.evaluate',{expression:LAYOUT,contextId:await world(),returnByValue:true});if(result.exceptionDetails||!result.result||!result.result.value)throw Error('Browsergroesse konnte nicht gelesen werden');return result.result.value;}catch(error){check();if(Date.now()>=deadline||!/Cannot find default execution context|Execution context was destroyed|Cannot find context/.test(error.message))throw error;this.nativeViewportContext=null;await pause();}}};
            const ready=async(width,height,level)=>{const deadline=Date.now()+1500;while(Date.now()<deadline){const value=await read();if(fits(value,width,height,level))return value;await pause();}throw Error('Native Browsergroesse wurde nicht uebernommen');};
            const painted=()=>this.lastScreencast&&this.lastScreencast.epoch===epoch&&this.lastScreencast.view===view;
            let bootstrap=reapply&&!painted();
            try{
                if(this.nativeViewportEpoch!==epoch){this.nativeViewportEpoch=epoch;this.nativeViewportSessions=new Set();}
                const sessions=this.nativeViewportSessions,live=new Set((this.tabs||[{session}]).map(tab=>tab.session));for(const entry of sessions)if(!live.has(entry))sessions.delete(entry);
                const newSession=!sessions.has(session);
                if(newSession){await send('Emulation.clearDeviceMetricsOverride');sessions.add(session);}
                const sameLayout=!reapply&&!newSession&&alreadyApplied(this,{epoch,session,view})&&
                    previous.pixelWidth===pixelWidth&&previous.pixelHeight===pixelHeight&&previous.zoom===zoom;
                // A capture-only change must not wait for the page's JS thread.
                let actual=sameLayout?{width:previous.width,height:previous.height,dpr:factor}:await read();
                if(Math.abs(actual.dpr-factor)>0.000001){changedZoom=true;await nativeZoom(pipe,factor,check);}
                if(bootstrap&&painted())bootstrap=false;
                if(newSession||bootstrap||!fits(actual,pixelWidth,pixelHeight,zoom)){
                    applied=true;await send('Emulation.setVisibleSize',{width:pixelWidth,height:pixelHeight});
                    actual=await ready(pixelWidth,pixelHeight,zoom);
                }
                if(bootstrap&&painted())bootstrap=false;
                if(bootstrap){
                    // Complete the new view's compositor surface before
                    // rearming its stream, including cold OOPIF hit testing.
                    // The readback is discarded; projection uses its own quality.
                    await send('Page.captureScreenshot',{format:'jpeg',quality:10,fromSurface:true,captureBeyondViewport:false,optimizeForSpeed:true});
                }
                const next={width:actual.width,height:actual.height,pixelWidth,pixelHeight,zoom};
                if(previous.width!==next.width||previous.height!==next.height||previous.pixelWidth!==pixelWidth||previous.pixelHeight!==pixelHeight||previous.zoom!==zoom)this.inputFrameGeneration=(this.inputFrameGeneration||0)+1;
                this.viewport=next;if(!sameLayout)this.emit('viewport',Object.assign({},next));
            }catch(error){
                // A close or renderer detach can cancel the compositor
                // readback before selection advances to its replacement.
                // Never roll back or stop the browser for that retired view.
                if((applied||changedZoom)&&valid()&&this.gate.check().allowed){
                    try{if(changedZoom)await nativeZoom(pipe,previous.zoom/100,check);await send('Emulation.setVisibleSize',{width:previous.pixelWidth,height:previous.pixelHeight});await ready(previous.pixelWidth,previous.pixelHeight,previous.zoom);}
                    catch(ignore){if(valid())this.emit('diagnostic','Browsergroesse konnte nicht wiederhergestellt werden');}
                }
                throw error;
            }
            if(bootstrap||wantedCapture!==previousCapture){
                // Capture size is separate from the page's CSS viewport. A
                // capture restart must never close tabs or reload the browser.
                try{await send('Page.stopScreencast');}catch(error){check();}
                if(this.releasePendingFrames)this.releasePendingFrames();
                try{
                    try{await start(wantedCapture);}catch(error){await start(wantedCapture);}
                    this.captureWidth=wantedCapture;
                }catch(error){
                    if(valid()&&wantedCapture!==previousCapture)await start(previousCapture).catch(()=>{});
                    throw error;
                }
            }
            return Object.assign({},this.viewport);
        };
        // A click or key queued after zoom must use the resulting CSS viewport.
        const work=(this.inputQueue||Promise.resolve()).catch(()=>{}).then(run);this.inputQueue=work;return work;
    }
};
