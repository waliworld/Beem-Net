'use strict';
// BMW's player runs outside the browser's private mount namespace. Give it
// a per-session, loopback-only live WAV source. No file, web page or phone
// remote receives audio or the capability URL.
const http=require('http'),crypto=require('crypto');

function header(){
    const h=Buffer.alloc(44);
    h.write('RIFF',0);h.writeUInt32LE(0xffffffff,4);h.write('WAVEfmt ',8);
    h.writeUInt32LE(16,16);h.writeUInt16LE(1,20);h.writeUInt16LE(2,22);
    h.writeUInt32LE(48000,24);h.writeUInt32LE(192000,28);
    h.writeUInt16LE(4,32);h.writeUInt16LE(16,34);
    h.write('data',36);h.writeUInt32LE(0xffffffff,40);
    return h;
}

class PlayerStream {
    constructor(){
        this.path='/'+crypto.randomBytes(24).toString('hex')+'.wav';
        this.sockets=new Set();this.reader=null;this.bytes=0;this.closed=false;
        this.server=http.createServer((req,res)=>this.request(req,res));
        this.server.maxConnections=4;
        this.server.on('connection',socket=>{
            this.sockets.add(socket);
            socket.on('close',()=>this.sockets.delete(socket));
            socket.setTimeout(3500,()=>socket.destroy());
        });
    }
    listen(){
        return new Promise((resolve,reject)=>{
            this.server.on('error',()=>{this.close();reject(new Error('audio-stream-unavailable'));});
            this.server.listen(0,'127.0.0.1',()=>{
                if(this.closed){this.server.close();reject(new Error('audio-stream-closed'));return;}
                this.host='127.0.0.1:'+this.server.address().port;
                this.url='http://'+this.host+this.path;resolve();
            });
        });
    }
    request(req,res){
        res.setHeader('Connection','close');
        res.setHeader('Cache-Control','no-store');
        if(this.closed||req.headers.host!==this.host||req.url!==this.path||
           req.headers.origin||!['GET','HEAD'].includes(req.method)){
            res.writeHead(404);res.end();return;
        }
        if(this.reader){res.writeHead(409);res.end();return;}
        res.setHeader('Content-Type','audio/wav');
        res.setHeader('Accept-Ranges','none');
        if(req.method==='HEAD'){res.end();return;}
        this.reader=res;this.bytes=0;this.blocked=false;
        const clear=()=>{if(this.reader===res){clearTimeout(this.stall);this.reader=null;}};
        res.on('close',clear);res.on('error',clear);
        res.on('drain',()=>{if(this.reader===res){clearTimeout(this.stall);this.blocked=false;}});
        res.write(header());
    }
    write(pcm){
        if(!this.reader||this.blocked)return;
        const reader=this.reader;
        this.blocked=!reader.write(pcm);
        // A stuck reader must not build an ever older soundtrack. Abort a
        // sustained stall and let the focus monitor release this player.
        if(this.blocked)this.stall=setTimeout(()=>{
            if(this.reader===reader){this.reader=null;reader.destroy();}
        },250);
        this.bytes+=pcm.length;
    }
    connected(){return !!this.reader&&this.bytes>=3840;}
    close(){
        clearTimeout(this.stall);this.closed=true;this.reader=null;
        if(this.server.listening)this.server.close();
        this.sockets.forEach(socket=>socket.destroy());
    }
}
module.exports=PlayerStream;
