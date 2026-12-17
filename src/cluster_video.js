'use strict';

const net=require('net');
const MapOutputHold=require('./map_output_hold');
const {WIDTH,HEIGHT,FPS,ATLAS_BYTES}=require('./cluster_video_source');
const SOCKET='/dev/shm/cluster-render/render.sock';
const JSON_TYPE=0x4a,FRAME_TYPE=0x46,REF=1;
const MAX_MESSAGE=65536;
// MGU Maps waits 800 ms after hiding its last page before releasing ctl.sock.
// Retry only an explicit handoff, never claim priority over the Maps owner.
const HANDOFF_DELAYS=[180,340,460];
const nowMs=()=>process.uptime()*1000;

function jsonMessage(value){
    const body=Buffer.from(JSON.stringify(value));
    const header=Buffer.alloc(5);
    header.writeUInt32LE(body.length+1);
    header[4]=JSON_TYPE;
    return Buffer.concat([header,body]);
}

// The host supplies the destination window. Fit the full movie inside it.
function videoPlacement(event,targets){
    const screen=targets&&targets[event.into];
    if(!screen||event.shown!==1)return null;
    const {x,y,w,h}=event;
    if(![x,y,w,h].every(Number.isSafeInteger)||x<0||y<0||w<2||h<2||
        x+w>screen.w||y+h>screen.h)return null;
    const scale=Math.min(w/WIDTH,h/HEIGHT);
    const width=Math.floor(WIDTH*scale),height=Math.floor(HEIGHT*scale);
    if(width<1||height<1)return null;
    return {target:event.into,x:x+Math.floor((w-width)/2),y:y+Math.floor((h-height)/2),w:width,h:height};
}

// The same applied coordinates and preset codes as Faster-ida's mediaWindow.
// On iDrive 7 the lower 74 panel rows are reserved even in full-screen mode.
const STRIP_TOP=646;
const X_QUARTERS=[2,1,3,2,2,1,3,1,3],Y_QUARTERS=[2,2,2,1,3,1,1,3,3];

function inside(box,screen){
    return !!(box&&screen&&[box.x,box.y,box.w,box.h].every(Number.isSafeInteger)&&
        box.x>=0&&box.y>=0&&box.w>0&&box.h>0&&box.x+box.w<=screen.w&&box.y+box.h<=screen.h);
}
function mapsPlacement(status,targets,host){
    if(!status||status.cluster!==1||status.map_held!==0)return null;
    const target=status.target;
    if(target!=='panel'&&target!=='map')return null;
    const screen=targets&&targets[target],box=status.map_window;
    if(!inside(box,screen))return null;
    const panel=target==='panel',hosted=status.hosted===1;
    if(hosted){
        if(!panel||!host||host.shown!==1||host.into!==target||!inside(host,screen)||
            box.x<host.x||box.y<host.y||box.x+box.w>host.x+host.w||box.y+box.h>host.y+host.h)return null;
    }else if(host&&host.into)return null;

    let {x,y,w,h}=box,percent=100,position=0;
    const heightLimit=panel?Math.min(screen.h,STRIP_TOP):screen.h;
    if(panel&&status.upper_panel===1&&!hosted){
        const layout=status.cluster_layout_limited===1?0:status.cluster_layout;
        if(!Number.isInteger(layout)||layout<0||layout>95)return null;
        if(layout){
            position=layout<6?layout-1:(layout-6)%9;
            percent=layout<6?85:50+5*Math.floor((layout-6)/9);
        }
        x=0;y=0;w=screen.w;h=heightLimit;
    }else h=Math.min(h,heightLimit-y);
    if(w<2||h<2)return null;
    const availableWidth=Math.floor(w*percent/100),availableHeight=Math.floor(h*percent/100);
    const fitWidth=Math.min(availableWidth,Math.round(availableHeight*WIDTH/HEIGHT));
    const fitHeight=Math.min(availableHeight,Math.round(availableWidth*HEIGHT/WIDTH));
    if(fitWidth<2||fitHeight<2)return null;
    return {target,hosted:hosted?'map':'',
        x:x+Math.floor((w-fitWidth)*X_QUARTERS[position]/4),y:y+Math.floor((h-fitHeight)*Y_QUARTERS[position]/4),
        w:fitWidth,h:fitHeight};
}

// Keep the Maps grant intact. Every resize starts from the full fitted
// rectangle, even if several changes arrive before the next picture.
function sized(box,percent){
    if(percent===100)return box;
    const w=Math.max(2,Math.floor(box.w*percent/100)),h=Math.max(2,Math.floor(box.h*percent/100));
    if(w>=box.w||h>=box.h)return box;
    return Object.assign({},box,{x:box.x+Math.floor((box.w-w)/2),y:box.y+Math.floor((box.h-h)/2),w,h});
}

function unchanged(a,b,fields){
    return a===b||!!(a&&b&&fields.every(field=>a[field]===b[field]));
}
const placementFields=['target','hosted','x','y','w','h','host_token'];
const hostFields=['into','shown','x','y','w','h','src_x','src_y','src_w','src_h','host_token'];
// Newer MGU Styles placements have a renderer-issued grant. Legacy hosts
// omit it, so leave the field off the wire for their layers and moves.
function hostToken(event){
    const token=event&&event.host_token;
    return Number.isInteger(token)&&token>0&&token<=0xffffffff?token:undefined;
}

class ClusterVideo {
    constructor(options){
        this.options=options;
        this.size=100;
        this.canZoom=false;this.zoom=100;
        this.blocked=false;
        this.socket=null;
        this.targets=null;this.placement=null;
        this.layer=false;
        this.followMaps=false;
        this.host=null;
        this.inFlight=false;
        this.hold=null;this.retiring=null;this.frameAt=0;
        this.nextFrame=0;this.timer=null;this.fps=FPS;
        this.retryAt=0;this.retries=0;this.liveSince=0;
        this.probeAt=0;this.sampleAt=0;this.sampleFrames=0;this.sentFps=null;
        this.sequence=0;
        this.lastStop=null;
        this.previousStatus=null;
    }
    move(box){
        const {x,y,w,h,host_token}=sized(box,this.size);
        this.socket.write(jsonMessage({op:'set',ref:REF,x,y,w,h,host_token}));
    }
    setSize(percent){
        if(![50,75,100].includes(percent)||percent===this.size)return;
        this.size=percent;
        if(this.layer&&this.placement&&this.options.allowed())this.move(this.placement);
    }
    cycleZoom(){
        if(!this.canZoom||!this.layer||!this.options.allowed())return;
        this.zoom=this.zoom===150?100:this.zoom+25;
        this.socket.write(jsonMessage({op:'video_zoom',ref:REF,zoom:this.zoom}));
    }
    status(){
        if(this.retries&&!this.layer)return {reason:'reconnecting'};
        if(this.lastStop)return this.lastStop;
        if(!this.socket&&this.previousStatus)return this.previousStatus;
        if(!this.targets)return {reason:'renderer-connecting'};
        if(!this.placement)return {reason:'waiting-window'};
        if(this.hold&&!this.hold.held)return {reason:'waiting-hold'};
        return {reason:this.layer?'playing':'waiting-frame'};
    }
    reset(){
        this.stop();this.lastStop=this.previousStatus=null;
    }
    sentRate(){
        return this.layer&&nowMs()-this.frameAt<500?this.sentFps:null;
    }
    fail(reason,detail){
        this.stop(reason,detail);
        this.options.failed(reason);
    }
    retryControl(reason){
        const attempt=this.retries;
        if(attempt>=HANDOFF_DELAYS.length||!this.options.allowed())return this.fail(reason);
        // Clear the old renderer first. The regular visibility tick will
        // probe a new picture and re-read placement before requesting a hold.
        this.stop();
        this.retries=attempt+1;
        this.retryAt=nowMs()+HANDOFF_DELAYS[attempt];
    }
    finishRelease(socket){
        const release=this.retiring;
        if(!release||release.socket!==socket)return;
        this.retiring=null;clearTimeout(release.timer);
        socket.destroy();release.hold.close();
    }
    connect(){
        this.followMaps=!!(this.options.followMaps&&this.options.followMaps());
        const socket=this.socket=net.createConnection(this.options.socketPath||SOCKET);
        let input=Buffer.alloc(0),closeReason='';
        const timeout=setTimeout(()=>{if(!this.targets)socket.destroy();},1500);
        socket.on('connect',()=>socket.write(jsonMessage({op:'hello',app:'mgu_browser_video',proto:1})));
        socket.on('drain',()=>{
            if(this.socket!==socket||!this.blocked)return;
            clearTimeout(this.timer);this.timer=null;
            this.blocked=false;this.update();
        });
        socket.on('error',error=>{
            closeReason=error.code==='ENOENT'||error.code==='ECONNREFUSED'?'renderer-missing':'renderer-disconnected';
        });
        socket.on('close',()=>{
            clearTimeout(timeout);
            this.finishRelease(socket);
            if(this.socket!==socket)return;
            // A two-second sleep would outlive a minimized player's pin.
            // The 500 ms stale-frame limit and Maps grant still apply.
            if(this.followMaps&&(this.targets||this.retries)&&closeReason!=='renderer-protocol'){
                this.retryControl(closeReason||'renderer-disconnected');return;
            }
            this.stop(closeReason||(this.targets?'renderer-disconnected':'renderer-timeout'));this.retryAt=nowMs()+2000;
        });
        socket.on('data',chunk=>{
            if(this.socket!==socket&&!(this.retiring&&this.retiring.socket===socket))return;
            input=Buffer.concat([input,chunk]);
            while(input.length>=5){
                const length=input.readUInt32LE(0);
                if(length<1||length>MAX_MESSAGE){closeReason='renderer-protocol';socket.destroy();return;}
                if(input.length<length+4)return;
                const type=input[4],body=input.subarray(5,length+4);
                input=input.subarray(length+4);
                if(type!==JSON_TYPE)continue;
                let event;
                try{event=JSON.parse(body.toString('utf8'));}catch(error){closeReason='renderer-protocol';socket.destroy();return;}
                if(!event||typeof event!=='object'){closeReason='renderer-protocol';socket.destroy();return;}
                if(this.socket!==socket){
                    if(event.ev==='status')this.finishRelease(socket);
                    continue;
                }
                if(event.ev==='hello'){
                    const targets=Object.create(null);
                    for(const entry of String(event.targets).split(',')){
                        const match=/^(panel|hud|map):(\d{2,4})x(\d{2,4})$/.exec(entry);
                        if(match)targets[match[1]]={w:Number(match[2]),h:Number(match[3])};
                    }
                    // RAMSES 27 offers the center map slot, not an ID7 panel.
                    // Use its advertised dimensions and never infer a target
                    // from the head-unit resolution or a widget's full canvas.
                    if(event.backend==='id8'){
                        delete targets.panel;
                        delete targets.hud;
                    }
                    if((event.backend!=='id7'&&event.backend!=='id8')||(!targets.panel&&!targets.hud&&!targets.map)){
                        this.fail('renderer-unsupported');return;
                    }
                    this.targets=targets;
                    this.canZoom=event.video_zoom===1;
                    if(!this.followMaps&&this.options.standalone&&this.options.standalone()&&targets.map){
                        const map=targets.map;
                        this.placement=videoPlacement({into:'map',shown:1,x:0,y:0,w:map.w,h:map.h},targets);
                    }
                    clearTimeout(timeout);
                }else if(event.ev==='fps_cap'){
                    // The renderer shares bandwidth with other layers (e.g. gauges).
                    const limit=event.fps||FPS;
                    if(Number.isInteger(event.fps)&&limit>=15&&limit<=FPS&&limit!==this.fps){
                        // Apply a change to the existing schedule. Repeated
                        // announcements must never push a picture into the future.
                        const cap=this.options.frameLimit&&this.options.frameLimit()||FPS;
                        if(this.nextFrame)this.nextFrame+=1000/Math.min(cap,limit)-1000/Math.min(cap,this.fps);
                        this.fps=limit;
                        clearTimeout(this.timer);this.timer=null;
                    }
                }else if(event.ev==='host'&&event.target==='map'&&this.followMaps){
                    const changed=!unchanged(this.host,event,hostFields);
                    this.host=event;
                    if(this.hold&&this.hold.sentAt!==null){
                        if(changed&&this.placement&&(this.placement.hosted||event.into)){
                            this.stop('layout-changed');
                            return;
                        }
                    }else this.applyMapPlacement();
                }else if(event.ev==='host'&&event.target==='map'&&!(this.options.standalone&&this.options.standalone())){
                    const next=videoPlacement(event,this.targets);
                    const token=hostToken(event);
                    if(next&&token!==undefined)next.host_token=token;
                    const previous=this.placement;
                    if(previous&&next&&previous.target===next.target){
                        if(previous.x===next.x&&previous.y===next.y&&previous.w===next.w&&previous.h===next.h&&previous.host_token===token)continue;
                        if(this.layer)this.move(next);
                    }else{
                        if(next||!this.hold)this.drop(socket);
                    }
                    this.placement=next;
                    if(!next&&this.hold){this.stop('layout-changed');return;}
                }else if(event.ev==='quarantine'||(event.ev==='error'&&event.ref===REF)){
                    this.fail(event.ev==='quarantine'?'renderer-quarantine':'renderer-refused',event.reason);return;
                }
            }
            if(this.socket===socket&&this.targets)this.update();
        });
    }
    applyMapPlacement(){
        const hold=this.hold;
        if(!hold||!hold.status||hold.status.map_held!==0)return;
        const next=mapsPlacement(hold.status,this.targets,this.host);
        if(next&&next.hosted&&hostToken(this.host)!==undefined)next.host_token=hostToken(this.host);
        if(unchanged(next,this.placement,placementFields))return;
        if(hold.sentAt!==null){this.stop('layout-changed');return;}
        this.placement=next;
    }
    openMapControl(socket){
        this.hold=new MapOutputHold(this.options.controlPath,(reason,transient)=>{
            if(this.socket!==socket)return;
            if(transient&&this.followMaps)return this.retryControl(reason);
            this.fail(reason);
        },status=>{
            if(this.socket!==socket)return;
            // Bound the wait for the first picture as well as later ones.
            // Renewals never extend this deadline without a fresh frame.
            if(this.hold.held&&!this.frameAt)this.frameAt=nowMs();
            if(this.followMaps){
                if(status.cluster!==1){this.hold.fail('unsupported');return;}
                this.applyMapPlacement();
            }
            this.update();
        });
    }
    stop(reason,detail){
        if(reason){
            const text=typeof detail==='string'?detail.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,180):'';
            this.lastStop={reason,detail:text};
        }else if(this.socket)this.previousStatus=this.status();
        clearTimeout(this.timer);this.timer=null;
        this.retryAt=this.retries=this.liveSince=0;
        this.probeAt=this.sampleAt=this.sampleFrames=0;this.sentFps=null;
        this.frameAt=this.nextFrame=0;this.fps=FPS;
        this.blocked=false;this.canZoom=false;this.zoom=100;
        const socket=this.socket,hold=this.hold,hadLayer=this.layer;
        this.socket=null;this.hold=null;this.targets=null;this.placement=null;this.host=null;this.layer=false;
        if(!socket)return;
        if(hold&&hadLayer&&!socket.destroyed){
            // A status reply is a barrier after the drop on the same stream.
            // Stop sending pictures immediately, then give navigation its slot.
            this.retiring={socket,hold,timer:setTimeout(()=>this.finishRelease(socket),500)};
            socket.write(jsonMessage({op:'drop',ref:REF}));
            socket.write(jsonMessage({op:'status'}));
        }else{socket.destroy();if(hold)hold.close();}
    }
    update(){
        if(!this.options.allowed()){this.stop();return;}
        const now=nowMs(),socket=this.socket;
        if(!socket){if(!this.retiring&&now>=this.retryAt)this.connect();return;}
        if(this.frameAt&&now-this.frameAt>=500){this.stop('frame-lost');return;}
        const placement=this.placement;
        // The UI visibility check runs at 10 Hz. Once placed, pace pictures
        // independently. Keep one request in flight and never queue missed frames.
        const needMapWindow=this.followMaps&&!placement;
        // Probe for a usable source before opening the Maps control socket.
        // Once open, wait for applied geometry and the hold acknowledgement.
        if(!this.targets||this.inFlight||this.timer||
            (needMapWindow?this.hold:!placement)||
            (this.hold&&(!this.hold.status||this.hold.sentAt!==null&&!this.hold.held)))return;
        // Use the initial eligibility probe for an immediately available
        // Maps window. Do not convert another picture just to throw it away.
        // The renderer still needs a fresh capture *after* the grant.
        if(this.hold&&this.hold.sentAt===null&&this.probeAt&&now-this.probeAt<120){
            this.probeAt=0;this.nextFrame=0;
            this.hold.request();return;
        }
        const cap=this.options.frameLimit&&this.options.frameLimit();
        const interval=1000/(cap?Math.min(cap,this.fps):this.fps);
        // Drain wakes us as soon as the transport catches up. Keep the
        // original deadline and still enforce the renderer's frame cap.
        this.blocked=socket.bufferSize>0;
        if(this.blocked||this.nextFrame-now>0.5){
            const wait=this.blocked?interval:this.nextFrame-now;
            this.timer=setTimeout(()=>{this.timer=null;this.update();},Math.ceil(wait));
            return;
        }
        this.inFlight=true;
        this.nextFrame=now-this.nextFrame>=interval?now+interval:this.nextFrame+interval;
        Promise.resolve().then(this.options.capture).then(atlas=>{
            if(socket!==this.socket)return;
            if(!this.options.allowed()){this.stop();return;}
            if(placement!==this.placement)return;
            // A late reply cannot revive a stale layer. A short rebuffer
            // on an existing layer must not refresh its deadline either.
            if(this.frameAt&&nowMs()-this.frameAt>=500){this.stop('frame-lost');return;}
            if(atlas==='waiting')return;
            const pixels=Buffer.isBuffer(atlas)?atlas:typeof atlas==='string'&&atlas.length===ATLAS_BYTES*4/3?Buffer.from(atlas,'base64'):null;
            if(!pixels||pixels.length!==ATLAS_BYTES||nowMs()-now>500){
                if(this.hold&&this.hold.sentAt!==null)this.stop('frame-lost');
                else this.nextFrame=nowMs()+100;
                return;
            }
            if(!this.hold){this.probeAt=now;this.openMapControl(socket);}
            if(!placement||!this.hold.request()||!this.hold.ready())return;
            if(!this.layer){
                const hosted=this.followMaps?placement.hosted:placement.target==='map'?'':'map';
                socket.write(jsonMessage(Object.assign({op:'layer',ref:REF,kind:'video',class:'ambient',z:-1000,
                    vw:WIDTH,vh:HEIGHT,fps:FPS,stall_ms:500,exclusive:0,contend:0,prewarm:0},sized(placement,this.size),{hosted})));
                this.layer=true;
            }
            const head=Buffer.alloc(19);
            head.writeUInt32LE(pixels.length+15);
            head[4]=FRAME_TYPE;head.writeUInt32LE(REF,5);head.writeUInt32LE(++this.sequence>>>0,9);
            socket.cork();socket.write(head);socket.write(pixels);socket.uncork();
            // A presentation callback can spend most of the frame budget
            // waiting for the decoder. Age the layer from the actual send.
            this.frameAt=nowMs();
            if(!this.liveSince)this.sampleAt=this.liveSince=this.frameAt;
            else{
                this.sampleFrames++;
                const elapsed=this.frameAt-this.sampleAt;
                if(elapsed>=1000){
                    this.sentFps=Math.round(this.sampleFrames*1000/elapsed);
                    this.sampleAt=this.frameAt;this.sampleFrames=0;
                }
            }
            // One lucky picture between failures must not restart the budget.
            if(this.retries&&this.frameAt-this.liveSince>=1000)this.retries=0;
            this.lastStop=null;
        }).catch(()=>{
            if(socket===this.socket)this.stop('capture-error');
        }).then(()=>{
            this.inFlight=false;
            if(this.socket)this.update();
        });
    }
    drop(socket){
        if(this.layer){socket.write(jsonMessage({op:'drop',ref:REF}));this.layer=false;this.zoom=100;}
    }
}

module.exports=ClusterVideo;
module.exports.mapsPlacement=mapsPlacement;
