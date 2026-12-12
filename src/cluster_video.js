'use strict';

const net=require('net');
const MapOutputHold=require('./map_output_hold');
const {WIDTH,HEIGHT,FPS,ATLAS_BYTES}=require('./cluster_video_source');
const SOCKET='/dev/shm/cluster-render/render.sock';
const JSON_TYPE=0x4a,FRAME_TYPE=0x46,REF=1;
const MAX_MESSAGE=65536;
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

class ClusterVideo {
    constructor(options){
        this.options=options;
        this.socket=null;
        this.targets=null;this.placement=null;
        this.layer=false;
        this.inFlight=false;
        this.hold=null;this.retiring=null;this.frameAt=0;
        this.nextFrame=0;this.timer=null;this.fps=FPS;
        this.retryAt=0;
        this.sequence=0;
    }
    finishRelease(socket){
        const release=this.retiring;
        if(!release||release.socket!==socket)return;
        this.retiring=null;clearTimeout(release.timer);
        socket.destroy();release.hold.close();
    }
    connect(){
        const socket=this.socket=net.createConnection(this.options.socketPath||SOCKET);
        let input=Buffer.alloc(0);
        const timeout=setTimeout(()=>{if(!this.targets)socket.destroy();},1500);
        socket.on('connect',()=>socket.write(jsonMessage({op:'hello',app:'mgu_browser_video',proto:1})));
        socket.on('error',()=>{});
        socket.on('close',()=>{
            clearTimeout(timeout);
            this.finishRelease(socket);
            if(this.socket!==socket)return;
            this.stop();this.retryAt=nowMs()+2000;
        });
        socket.on('data',chunk=>{
            if(this.socket!==socket&&!(this.retiring&&this.retiring.socket===socket))return;
            input=Buffer.concat([input,chunk]);
            while(input.length>=5){
                const length=input.readUInt32LE(0);
                if(length<1||length>MAX_MESSAGE){socket.destroy();return;}
                if(input.length<length+4)return;
                const type=input[4],body=input.subarray(5,length+4);
                input=input.subarray(length+4);
                if(type!==JSON_TYPE)continue;
                let event;
                try{event=JSON.parse(body.toString('utf8'));}catch(error){socket.destroy();return;}
                if(!event||typeof event!=='object'){socket.destroy();return;}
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
                    if(event.backend!=='id7'||(!targets.panel&&!targets.hud&&!targets.map)){
                        this.options.failed();return;
                    }
                    this.targets=targets;
                    if(this.options.standalone&&this.options.standalone()&&targets.map){
                        const map=targets.map;
                        this.placement=videoPlacement({into:'map',shown:1,x:0,y:0,w:map.w,h:map.h},targets);
                    }
                    clearTimeout(timeout);
                }else if(event.ev==='fps_cap'){
                    // The renderer shares bandwidth with other layers (e.g. gauges).
                    if(Number.isInteger(event.fps)&&(event.fps===0||event.fps>=15&&event.fps<=FPS)){
                        this.fps=event.fps||FPS;
                        this.nextFrame=nowMs()+1000/this.fps;
                        clearTimeout(this.timer);this.timer=null;
                    }
                }else if(event.ev==='host'&&event.target==='map'&&!(this.options.standalone&&this.options.standalone())){
                    const next=videoPlacement(event,this.targets);
                    const previous=this.placement;
                    if(previous&&next&&previous.target===next.target){
                        if(previous.x===next.x&&previous.y===next.y&&previous.w===next.w&&previous.h===next.h)continue;
                        if(this.layer)socket.write(jsonMessage({op:'set',ref:REF,x:next.x,y:next.y,w:next.w,h:next.h}));
                    }else{
                        if(next||!this.hold)this.drop(socket);
                    }
                    this.placement=next;
                    if(!next&&this.hold){this.stop();return;}
                }else if(event.ev==='quarantine'||(event.ev==='error'&&event.ref===REF)){
                    this.options.failed();return;
                }
            }
            if(this.socket===socket&&this.placement)this.update();
        });
    }
    stop(){
        clearTimeout(this.timer);this.timer=null;
        this.nextFrame=0;this.fps=FPS;
        const socket=this.socket,hold=this.hold,hadLayer=this.layer;
        this.socket=null;this.hold=null;this.targets=null;this.placement=null;this.layer=false;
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
        if(this.hold&&now-this.frameAt>=500){this.stop();return;}
        const placement=this.placement;
        // The UI visibility check runs at 10 Hz. Once placed, pace pictures
        // independently. Keep one request in flight and never queue missed frames.
        if(!placement||this.inFlight||this.timer)return;
        const interval=1000/this.fps;
        if(socket.bufferSize>0||(this.hold&&!this.hold.held)){
            this.nextFrame=now+interval;
        }
        if(this.nextFrame-now>0.5){
            this.timer=setTimeout(()=>{this.timer=null;this.update();},Math.ceil(this.nextFrame-now));
            return;
        }
        this.inFlight=true;
        this.nextFrame=now-this.nextFrame>=interval?now+interval:this.nextFrame+interval;
        Promise.resolve().then(this.options.capture).then(atlas=>{
            if(socket!==this.socket)return;
            if(!this.options.allowed()){this.stop();return;}
            if(placement!==this.placement)return;
            const pixels=Buffer.isBuffer(atlas)?atlas:typeof atlas==='string'&&atlas.length===ATLAS_BYTES*4/3?Buffer.from(atlas,'base64'):null;
            if(!pixels||pixels.length!==ATLAS_BYTES||nowMs()-now>500){
                if(this.hold)this.stop();
                else this.nextFrame=nowMs()+100;
                return;
            }
            this.frameAt=now;
            if(!this.hold){
                this.hold=new MapOutputHold(this.options.controlPath,()=>{
                    if(this.socket===socket){this.stop();this.options.failed();}
                });
            }
            if(!this.hold.ready())return;
            if(!this.layer){
                socket.write(jsonMessage(Object.assign({op:'layer',ref:REF,kind:'video',hosted:placement.target==='map'?'':'map',class:'ambient',z:-1000,
                    vw:WIDTH,vh:HEIGHT,fps:FPS,stall_ms:500,exclusive:0,contend:0,prewarm:0},placement)));
                this.layer=true;
            }
            const head=Buffer.alloc(19);
            head.writeUInt32LE(pixels.length+15);
            head[4]=FRAME_TYPE;head.writeUInt32LE(REF,5);head.writeUInt32LE(++this.sequence>>>0,9);
            socket.cork();socket.write(head);socket.write(pixels);socket.uncork();
        }).catch(()=>{
            if(socket===this.socket)this.stop();
        }).then(()=>{
            this.inFlight=false;
            if(this.socket&&this.placement)this.update();
        });
    }
    drop(socket){
        if(this.layer){socket.write(jsonMessage({op:'drop',ref:REF}));this.layer=false;}
    }
}

module.exports=ClusterVideo;
