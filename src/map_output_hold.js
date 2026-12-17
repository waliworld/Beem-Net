'use strict';

const net=require('net');
const CONTROL='/dev/shm/waze-on-cluster/ctl.sock';
function clock(){const t=process.hrtime();return t[0]*1000+t[1]/1e6;}

// Maps on Cluster admits one owner. Observing status has no effect on its
// outputs. A producer requests the hold only once it can deliver a picture.
class MapOutputHold {
    constructor(path, onLost, onStatus){
        this.socket=net.createConnection(path||CONTROL);
        this.status=null;
        this.held=false;
        this.sentAt=null;
        this.closed=false;
        let input='';
        const fail=(reason,transient)=>{
            if(this.closed||this.failed)return;
            this.failed=true;
            clearTimeout(this.timeout);
            onLost(typeof reason==='string'?reason:'unavailable',transient===true);
        };
        this.fail=fail;
        this.timeout=setTimeout(()=>fail(this.status?'no-window':'unavailable'),3000);
        this.socket.setEncoding('utf8');
        this.socket.on('error',e=>fail('unavailable',['ENOENT','ECONNREFUSED','ECONNRESET','EPIPE'].includes(e.code)));
        this.socket.on('close',()=>fail('unavailable',true));
        this.socket.on('data',chunk=>{
            if(this.closed||this.failed)return;
            input+=chunk;
            let end;
            while((end=input.indexOf('\n'))>=0){
                if(end>65536){fail();return;}
                let status;
                try{status=JSON.parse(input.slice(0,end));}catch(error){fail();return;}
                input=input.slice(end+1);
                if(!status||status.ev!=='status')continue;
                if(status.reason==='busy'){fail('busy',this.sentAt===null);return;}
                if(status.map_held!==0&&status.map_held!==1){fail('unsupported');return;}
                if(status.cluster===0){fail('disabled');return;}
                if(status.map_held===1){
                    if(this.sentAt===null){fail('busy');return;}
                    this.held=true;
                    clearTimeout(this.timeout);
                }else if(this.held){fail('unavailable');return;}
                this.status=status;
                if(onStatus)onStatus(status);
                if(this.closed||this.failed)return;
            }
            if(input.length>65536)fail();
        });
    }
    renew(){
        this.socket.write('{"cmd":"hold-map","on":1}\n');
        this.sentAt=clock();
    }
    request(){
        if(this.closed||this.failed||!this.status)return false;
        if(this.sentAt===null){
            if(this.status.map_held!==0)return false;
            clearTimeout(this.timeout);
            this.timeout=setTimeout(()=>this.fail('unavailable'),1800);
            this.renew();
        }
        return true;
    }
    ready(){
        if(this.closed||this.failed||!this.held)return false;
        const age=clock()-this.sentAt;
        if(age>=2000){this.fail('unavailable');return false;}
        if(age>=1000)this.renew();
        return true;
    }
    close(){
        if(this.closed)return;
        this.closed=true;this.held=false;clearTimeout(this.timeout);
        // Owner disconnect also releases the hold if the explicit command is lost.
        if(this.socket.destroyed||this.sentAt===null)this.socket.destroy();
        else this.socket.end('{"cmd":"hold-map","on":0}\n',()=>this.socket.destroy());
    }
}
module.exports=MapOutputHold;
