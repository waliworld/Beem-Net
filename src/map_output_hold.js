'use strict';

const net=require('net');
const CONTROL='/dev/shm/waze-on-cluster/ctl.sock';
function clock(){const t=process.hrtime();return t[0]*1000+t[1]/1e6;}

// The map service grants one control connection. It closes a second client
// with "busy" and restores navigation when the owning connection closes.
class MapOutputHold {
    constructor(path,onLost){
        this.socket=net.createConnection(path||CONTROL);
        this.held=false;
        this.sentAt=null;
        this.closed=false;
        let input='';
        const fail=()=>{if(!this.closed&&!this.failed){this.failed=true;onLost();}};
        this.fail=fail;
        this.timeout=setTimeout(fail,1800);
        this.socket.setEncoding('utf8');
        this.socket.on('error',fail);
        this.socket.on('close',fail);
        this.socket.on('data',chunk=>{
            if(this.closed)return;
            input+=chunk;
            let end;
            while((end=input.indexOf('\n'))>=0){
                if(end>65536){fail();return;}
                let m;
                try{m=JSON.parse(input.slice(0,end));}catch(error){fail();return;}
                input=input.slice(end+1);
                if(!m||m.ev!=='status')continue;
                if(m.map_held!==0&&m.map_held!==1){fail();return;}
                if(this.sentAt===null){
                    if(m.map_held!==0){fail();return;}
                    this.renew();
                }else if(m.map_held===1){
                    this.held=true;clearTimeout(this.timeout);
                }else if(this.held){fail();return;}
            }
            if(input.length>65536)fail();
        });
    }
    renew(){
        this.socket.write('{"cmd":"hold-map","on":1}\n');
        this.sentAt=clock();
    }
    ready(){
        if(this.closed||this.failed||!this.held)return false;
        const age=clock()-this.sentAt;
        if(age>=2000){this.fail();return false;}
        if(age>=1000)this.renew();
        return true;
    }
    close(){
        if(this.closed)return;
        this.closed=true;this.held=false;clearTimeout(this.timeout);
        // Owner disconnect also releases the hold if the explicit command is lost.
        if(this.socket.destroyed||this.sentAt===null)this.socket.destroy();
        else this.socket.end('{"cmd":"hold-map","on":0}\n');
    }
}
module.exports=MapOutputHold;
