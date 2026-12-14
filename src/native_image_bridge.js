'use strict';
// Adapt this app's pixel images to the repo renderer's documented native pixmap
// protocol. Keeps the framework's native touch, layout and controller handling.
const {band}=require('./frame_delta');
let controllerHandler=null;
const MOVIE=702, MOVIE_MARKER=0xffffffff;
const fixed={1:2,2:6,4:7,5:8,7:9,8:12,9:7,12:4,13:5,14:1,15:10,16:2,17:4,18:7};
function convert(words,video=false) {
    const out=new Uint32Array(words);let i=0,write=0;
    while(i<out.length){
        const op=words[i];let size=fixed[op];
        if(op===3)size=6+2*words[i+5];else if(op===6)size=7+2*words[i+6];
        else if(op===10)size=2+9*words[i+1];else if(op===11)size=4+8*words[i+3];
        if(!size||i+size>words.length)throw new Error('Invalid renderer recording');
        const movie=op===18&&words[i+1]===MOVIE&&words[i+2]===MOVIE_MARKER;
        // A recording can outlive its movie and replay after the surface drops.
        if(movie&&!video){i+=size;continue;}
        if(op===18){
            out[write]=movie?19:18;
            out[write+1]=words[i+3];out[write+2]=words[i+4];out[write+3]=words[i+5];out[write+4]=words[i+6];out[write+5]=0;out[write+6]=words[i+1];
        }else if(i!==write)out.set(words.subarray(i,i+size),write);
        i+=size;write+=size;
    }
    return write===out.length?out:out.subarray(0,write);
}
function packet(type,payload){const head=Buffer.alloc(8);head.writeUInt32LE(type);head.writeUInt32LE(payload.length,4);return Buffer.concat([head,payload]);}
function ints(values){const b=Buffer.alloc(values.length*4);values.forEach((v,i)=>b.writeUInt32LE(v>>>0,i*4));return b;}
// Every setImage() bumps the image version. markDirty() records which rows
// that version changed; the upload then sends the union of all bands since the
// version this renderer connection already has, or the full image when the
// record does not reach back far enough.
const DIRTY_LOG=24;
const uploads=new WeakMap();
function frameInFlight(data){return uploads.has(data);}
function rendererBusy(client){return client.native&&client.sock&&client.sock.bufferSize>0;}
function movieSupported(display){const client=display&&display.gpu;return !!(client&&client.ready&&client.native&&client.movieCap);}
function drawMovie(display,cv,path,x,y,w,h){
    if(!movieSupported(display)||typeof cv._grow!=='function')return false;
    display.gpu.moviePath=path;
    // The pinned kit preserves IMAGE words across composition, snapshots and
    // software replay. Reserve an unbound IMAGE as a movie placeholder there.
    const i=cv.n;
    cv._grow(7);
    cv.u[i]=18;cv.u[i+1]=MOVIE;cv.u[i+2]=MOVIE_MARKER;
    cv.f[i+3]=x;cv.f[i+4]=y;cv.f[i+5]=w;cv.f[i+6]=h;cv.n+=7;
    return true;
}
function dropMovie(display){
    const client=display&&display.gpu;
    if(!client)return;
    client.moviePath=null;
    if(client.registeredMovie&&client.connected&&client.native)client._write(packet(14,ints([MOVIE])));
    client.registeredMovie=null;
}
function markDirty(id,dirty,patch){
    const rec=require('./kit/record'),im=rec.imageById.get(id);if(!im)return;
    const log=im.dirtyLog||(im.dirtyLog=[]);
    im.latestPatch=patch?{version:im.ver,pixels:patch}:null;
    if(!dirty||!(dirty.rows>0)){log.length=0;return;}
    const x=dirty.x||0;
    log.push({ver:im.ver,x,right:x+(dirty.w||im.w),y:dirty.y,end:dirty.y+dirty.rows,w:im.w,h:im.h});if(log.length>DIRTY_LOG)log.shift();
}
function dirtySince(im,sentVer){
    const log=im.dirtyLog;if(!log||!log.length||typeof sentVer!=='number')return null;
    let x=im.w,right=0,y=Infinity,end=0,expected=(sentVer+1)>>>0,found=false;
    for(const entry of log){
        if(!found){if(entry.ver!==expected)continue;found=true;}
        else if(entry.ver!==expected)return null;
        if(entry.w!==im.w||entry.h!==im.h)return null;
        x=Math.min(x,entry.x||0);right=Math.max(right,entry.right||im.w);
        y=Math.min(y,entry.y);end=Math.max(end,entry.end);expected=(expected+1)>>>0;
    }
    // Every version up to the current one must be covered.
    if(!found||((expected-1)>>>0)!==im.ver)return null;
    return x===0&&right===im.w?{y,rows:end-y}:{x,y,w:right-x,rows:end-y};
}
function install(){
    const rec=require('./kit/record'),{RenderClient}=require('./kit/renderd'),{Display}=require('./kit/display');
    const oldImage=RenderClient.prototype._ensureImage,oldFrame=RenderClient.prototype.frame;
    const oldReset=RenderClient.prototype._reset,oldData=RenderClient.prototype._data;
    RenderClient.prototype._reset=function(){this.registeredMovie=null;return oldReset.call(this);};
    RenderClient.prototype._data=function(data){
        // The kit reads this handshake but keeps only the touch/controller bits.
        if(!this.ready||this.registeredMovie){
            const bytes=Buffer.concat([this.inbuf,data]);
            for(let i=0;i+8<=bytes.length;){
                const type=bytes.readUInt32LE(i),length=bytes.readUInt32LE(i+4);
                if(i+8+length>bytes.length)break;
                if(type===0x4d520101&&length>=12)this.movieCap=!!(bytes.readUInt32LE(i+16)&16);
                // The daemon reports a refused video file without closing
                // the connection. Stop offering the layer on this connection.
                if(type===103&&this.registeredMovie)this.movieCap=false;
                i+=8+length;
            }
        }
        return oldData.call(this,data);
    };
    RenderClient.prototype._ensureImage=function(id){
        if(!this.native)return oldImage.call(this,id);
        const im=rec.imageById.get(id);if(!im||!im.data||this.sent.image.get(id)===im.ver)return;
        this.browserShapes=this.browserShapes||new Map();const shape=im.w+'x'+im.h;
        const sent=this.sent.image.get(id);
        let rect=null;
        if(sent===undefined||this.browserShapes.get(id)!==shape){
            this._write(packet(0x4d520003,ints([id,im.w,im.h,2,1])));this.browserShapes.set(id,shape);
        }else rect=dirtySince(im,sent);
        const patch=rect&&im.latestPatch;
        const reuse=patch&&patch.version===im.ver&&((sent+1)>>>0)===im.ver;
        if(!rect)rect={y:0,rows:im.h};
        // X_PIXELS: id, one rect (x, y, w, h), then that rect's rows. Header and
        // pixels are written separately so the band is not copied again.
        const data=im.data,rgba=Buffer.isBuffer(data)?data:Buffer.from(data.buffer,data.byteOffset,data.byteLength);
        const pixels=reuse?patch.pixels:band({width:im.w,rgba},rect);
        const shared=!reuse&&rect.w===undefined;
        const head=Buffer.alloc(8);head.writeUInt32LE(0x4d520004);head.writeUInt32LE(24+pixels.length,4);
        this._write(Buffer.concat([head,ints([id,1,rect.x||0,rect.y,rect.w||im.w,rect.rows])]));
        if(this.sock&&this.connected){
            // Keep the frame immutable until the socket releases its view.
            // BrowserClient copies only when a delta would modify these bytes.
            if(!shared)this.sock.write(pixels);
            else{
                uploads.set(data,(uploads.get(data)||0)+1);
                this.sock.write(pixels,()=>{
                    const remaining=uploads.get(data)-1;
                    if(remaining)uploads.set(data,remaining);else uploads.delete(data);
                });
            }
        }else this._write(pixels);
        this.sent.image.set(id,im.ver);
    };
    RenderClient.prototype.frame=function(r){
        if(!this.native)return oldFrame.call(this,r);
        if(rendererBusy(this))return false;
        const path=this.movieCap&&this.moviePath;
        if(path&&this.ready&&this.placement&&this.registeredMovie!==path){
            const body=Buffer.alloc(4+Buffer.byteLength(path)+1+3);
            body.writeUInt32LE(MOVIE);body.write(path,4);
            this._write(packet(13,body.subarray(0,body.length&~3)));this.registeredMovie=path;
        }
        return oldFrame.call(this,Object.assign({},r,{words:()=>convert(r.words(),!!path)}));
    };
    const oldSend=Display.prototype._send;
    Display.prototype._send=function(name,out,softImage,force){
        // Leave the previous recorded frame unchanged so the next draw can
        // retry with the latest image and all intervening dirty rows.
        if(this.gpu&&rendererBusy(this.gpu))return;
        return oldSend.call(this,name,out,softImage,force);
    };
    const oldCcu=Display.prototype._ccu;
    Display.prototype._ccu=function(v){
        if(controllerHandler&&controllerHandler(v)){
            this.ccuLast={k:Number(v.frontRotaryEncoderOperation),pb:Number(v.frontRotaryEncoderPushButton),df:Number(v.frontRotaryEncoderDeflection)};return;
        }
        return oldCcu.call(this,v);
    };
}
module.exports={install,convert,markDirty,dirtySince,frameInFlight,movieSupported,drawMovie,dropMovie,setControllerHandler:fn=>{controllerHandler=fn;}};
