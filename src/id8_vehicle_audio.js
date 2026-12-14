'use strict';
// iDrive 8 DynamicMediaPlayer protocol as used by BeeMTube2 on the G87/G80.
// The live source differs from its downloaded files. Do not report success
// until the player actually opens our stream, even if every RPC returns OK.
const IFACE='de.bmw.infotainment.entertainment.dynamicmediaplayer.DynamicMediaPlayer';
const INSTANCE='DynamicMediaPlayerTempMedia';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const success=r=>r&&r.dynMediaPlayerError==='OK';

// The Store normally generates the app's interface. Some MainApp 21
// versions ship the player description only in their generated SDK tree.
// Keep proxy creation on the kit's serialized native queue in either case.
function unitDescriptor(io){
    const root='/usr/lib/oap-mainapp21/src-gen';
    for(const dir of [root+'/someip',root]){
        let names;
        try{names=io.readdirSync(dir);}catch(e){continue;}
        for(const name of names.filter(n=>/^(?:[a-z0-9_]+_)?DynamicMediaPlayer\w*\.json$/i.test(n)).sort()){
            try{
                const file=dir+'/'+name,stat=io.lstatSync(file);
                if(!stat.isFile()||stat.uid!==0||stat.mode&0o022||stat.size>1048576)continue;
                const text=io.readFileSync(file,'utf8');
                if(!text.includes(INSTANCE)||!text.includes('getAudioFocus')||!text.includes('createPlaylist'))continue;
                const cfg=JSON.parse(text);
                if(cfg&&typeof cfg==='object'&&!Array.isArray(cfg))return cfg;
            }catch(e){/* Try the next firmware descriptor. */}
        }
    }
    return null;
}

class DynamicAudio {
    constructor(options){
        this.o=options;this.dynamic=true;this.serial=Promise.resolve();this.intent=0;this.count=0;
        this.providerEpoch=0;this.report('idle');
    }
    report(reason){
        this.status={supported:!!this.o.signals,owned:!!this.token,connected:reason==='connected',reason};
        this.o.onStatus(this.status);return this.status;
    }
    task(work){
        const result=this.serial.then(work);
        this.serial=result.catch(()=>{});return result;
    }
    check(intent){
        if(intent!==this.intent||!this.o.visible())throw Error('audio-not-visible');
        if(this.lost)throw Error('audio-route-interrupted');
    }
    async call(method,args){
        if(this.available===false||this.focusEpoch!==this.providerEpoch)throw Error('audio-service-unavailable');
        try{return await this.o.signals.call(this.proxy,method,args,2000);}
        catch(e){throw Error('audio-service-unavailable');}
    }
    async open(intent){
        const s=this.o.signals;
        if(!s||!s.proxy||!s.call)throw Error('audio-sdk-unavailable');
        if(!this.proxy){
            try{
                const proxy=this.proxy=await s.proxy(IFACE,INSTANCE);
                if(s.onAvailable){
                    this.available=false;
                    await s.onAvailable(proxy,up=>{
                        if(this.proxy!==proxy)return;
                        if(this.available&&!up){
                            // Tokens belong to one player process. A replacement
                            // can issue the same number to a different app.
                            this.providerEpoch++;
                            if(this.token){
                                this.lost=true;
                                clearInterval(this.timer);
                                this.task(async()=>{
                                    if(!this.token||this.focusEpoch===this.providerEpoch)return;
                                    await this.disconnect();this.report('audio-route-interrupted');
                                });
                            }
                        }
                        this.available=!!up;
                    });
                }
            }catch(e){this.proxy=null;throw Error('audio-sdk-unavailable');}
        }
        const until=Date.now()+(this.o.waitMs||3500);
        while(this.available===false){
            this.check(intent);
            if(Date.now()>=until)throw Error('audio-service-unavailable');
            await sleep(this.o.pollMs||100);
        }
    }
    heartbeat(intent){
        const token=this.token;
        this.timer=setInterval(async()=>{
            if(intent!==this.intent||this.beating)return;
            this.beating=true;
            try{
                this.check(intent);
                const r=await this.call('heartBeat',{token});
                if(r&&r.dynMediaPlayerError&&!success(r))throw Error('audio-route-interrupted');
                if(this.status.connected&&!(await this.o.reading()))throw Error('audio-route-interrupted');
            }catch(e){
                if(intent===this.intent&&this.token===token){
                    this.lost=true;
                    this.task(async()=>{
                        if(this.token!==token||intent!==this.intent)return;
                        await this.disconnect();this.report('audio-route-interrupted');
                    });
                }
            }finally{this.beating=false;}
        },this.o.beatMs||1500);
        if(this.timer.unref)this.timer.unref();
    }
    acquire(){
        const intent=this.intent;
        return this.task(async()=>{
            this.check(intent);
            if(this.token&&this.status.connected)return this.status;
            this.report('connecting');
            try{
                await this.open(intent);this.check(intent);
                this.focusEpoch=this.providerEpoch;
                const r=await this.call('getAudioFocus',{clientId:'mgu_browser',clientName:'Beem-Net',timeOutHeartBeatTimer:0});
                if(this.focusEpoch!==this.providerEpoch)throw Error('audio-service-unavailable');
                if(!success(r)||!r.token)throw Error('audio-focus-unavailable');
                const token=this.token=r.token;
                this.check(intent);this.heartbeat(intent);
                this.started=true;
                const route=await this.o.start();
                this.check(intent);
                if(!route||route.route!=='mgu-dynamic'||!route.streamURL)throw Error('audio-output-unavailable');
                // Temporary media type 3, logging ID OA9B, two-byte item counter.
                const id=Buffer.from([3,0x9b,0,0]);
                id.writeUInt16BE(++this.count&65535,2);
                const item={id,pos:1,metadata:[
                    {key:'ITEM_ID',value:{id:Buffer.from(id)}},
                    {key:'FILE_NAME',value:{stringValue:route.streamURL}}
                ]};
                const deadline=Date.now()+(this.o.waitMs||3500);
                this.submitted=true;
                for(;;){
                    const reply=await this.call('createPlaylist',{token,newPlaylist:[item]});
                    this.check(intent);
                    if(success(reply))break;
                    if(!reply||reply.dynMediaPlayerError!=='CONNECTION_STATE_NOT_VALID'||Date.now()>=deadline)throw Error('audio-playlist-refused');
                    await sleep(200);this.check(intent);
                }
                const start=await this.call('setCurrentItemPositionAndTime',{token,newPosition:1,newTimeElapsed:0});
                this.check(intent);
                if(start&&start.dynMediaPlayerError&&!success(start))throw Error('audio-playlist-refused');
                const until=Date.now()+(this.o.waitMs||3500);
                do{
                    const reading=await this.o.reading();this.check(intent);
                    if(reading)return this.report('connected');
                    await sleep(this.o.pollMs||100);this.check(intent);
                }while(Date.now()<until);
                throw Error('audio-stream-unread');
            }catch(e){
                await this.disconnect();this.report(e.message);throw e;
            }
        });
    }
    async disconnect(){
        clearInterval(this.timer);
        const token=this.token;this.token=null;
        if(this.started){this.started=false;try{await this.o.stop();}catch(e){}}
        if(!token)return;
        if(this.submitted){
            this.submitted=false;
            await this.call('createPlaylist',{token,newPlaylist:[]}).catch(()=>{});
        }
        await this.call('releaseAudioFocus',{token}).catch(()=>{});
    }
    release(){
        ++this.intent;clearInterval(this.timer);
        return this.task(async()=>{await this.disconnect();this.lost=false;return this.report('idle');});
    }
}
module.exports=DynamicAudio;
module.exports.unitDescriptor=unitDescriptor;
