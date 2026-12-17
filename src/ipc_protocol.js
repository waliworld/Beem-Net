'use strict';
const EventEmitter=require('events');
const MAX_JSON=512*1024;
class Channel extends EventEmitter {
    constructor(socket,atlasBytes){super();this.atlasBytes=atlasBytes;this.socket=socket;this.header=Buffer.alloc(8);this.headerAt=0;this.body=null;this.bodyAt=0;socket.on('data',b=>this.receive(b));socket.on('close',()=>this.emit('closed'));socket.on('error',()=>{});}
    receive(data){
        let at=0;
        while(at<data.length){
            if(!this.body){
                const n=Math.min(8-this.headerAt,data.length-at);data.copy(this.header,this.headerAt,at,at+n);this.headerAt+=n;at+=n;
                if(this.headerAt<8)return;
                this.type=this.header.readUInt32LE(0);const length=this.header.readUInt32LE(4),max=this.type===1?MAX_JSON:4*1024*1024;
                // Only a frontend expecting a fixed-size atlas can accept type 3.
                const atlas=this.type===3&&this.atlasBytes&&length===4+this.atlasBytes;
                if((!atlas&&this.type!==1&&this.type!==2)||!length||length>max){this.socket.destroy();return;}
                // Allocate once per bounded frame, avoiding quadratic copies of
                // ~2 MiB pixel buffers on the headunit's Node 8 runtime.
                this.body=Buffer.allocUnsafe(length);this.bodyAt=0;
            }
            const n=Math.min(this.body.length-this.bodyAt,data.length-at);data.copy(this.body,this.bodyAt,at,at+n);this.bodyAt+=n;at+=n;
            if(this.bodyAt<this.body.length)return;
            const b=this.body,type=this.type;this.body=null;this.headerAt=0;
            if(type===3){
                this.emit('json',{id:b.readUInt32LE(0),result:{atlas:b.slice(4)}});
                continue;
            }
            if(type===1){let m;try{m=JSON.parse(b.toString('utf8'));}catch(e){this.socket.destroy();return;}this.emit('json',m);}else this.emit('frame',b);
        }
    }
    // Type 3 is a little-endian request id followed by the raw YUV atlas.
    // Older frontends and empty captures still get a normal JSON reply.
    clusterReply(message,result){
        const id=message.id;
        const binary=message.binary===true&&id>0&&id<=0xffffffff;
        if(binary&&result&&result.atlas){
            const raw=Buffer.isBuffer(result.atlas);
            let pixels=result.atlas;
            if(!raw){
                // The browser returns unpadded base64. Reuse one decode
                // buffer per channel only once the previous write completed.
                if(typeof pixels!=='string'||!pixels.length||pixels.length%4||pixels.length>MAX_JSON)
                    return this.json({id,result:{}});
                const length=pixels.length*3/4;
                const out=this.spareAtlas&&this.spareAtlas.length===length?this.spareAtlas:Buffer.allocUnsafe(length);
                this.spareAtlas=null;
                if(out.write(pixels,0,length,'base64')!==length)return this.json({id,result:{}});
                pixels=out;
            }
            const head=Buffer.alloc(4);head.writeUInt32LE(id,0);
            return this.sendParts(3,[head,pixels],raw?undefined:()=>{this.spareAtlas=pixels;});
        }
        return this.json({id,result:result||{}});
    }
    send(type,body){return this.sendParts(type,[body]);}
    // Writes header and payload parts without concatenating them, so a frame
    // band is never copied again on the way to the socket.
    sendParts(type,parts,onPayloadWritten){
        if(this.socket.destroyed)return false;let length=0;for(const p of parts)length+=p.length;
        const h=Buffer.alloc(8);h.writeUInt32LE(type);h.writeUInt32LE(length,4);
        this.socket.cork();let ok=this.socket.write(h);
        for(let i=0;i<parts.length;i++){
            if(parts[i].length)ok=this.socket.write(parts[i],i===parts.length-1?onPayloadWritten:undefined)&&ok;
        }
        this.socket.uncork();return ok;
    }
    pending(){return this.socket.writableLength||this.socket.bufferSize||0;}
    json(value){
        let body=Buffer.from(JSON.stringify(value));
        if(body.length>MAX_JSON)body=Buffer.from(JSON.stringify(value&&Number.isInteger(value.id)?{id:value.id,error:'Browser-Nachricht zu groß'}:{event:'fault',value:'Browser-Nachricht zu groß'}));
        return this.send(1,body);
    }
}
Channel.MAX_JSON=MAX_JSON;
module.exports=Channel;
