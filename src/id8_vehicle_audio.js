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
    async focus(intent){
        await this.open(intent);this.check(intent);
        this.focusEpoch=this.providerEpoch;
        const r=await this.call('getAudioFocus',{clientId:'mgu_browser',clientName:'Beem-Net',timeOutHeartBeatTimer:0});
        if(this.focusEpoch!==this.providerEpoch)throw Error('audio-service-unavailable');
        if(!success(r)||!r.token)throw Error('audio-focus-unavailable');
        this.token=r.token;
        this.check(intent);this.heartbeat(intent);
    }
    async play(intent,location,size){
        const token=this.token;
        // Temporary media type 3, logging ID OA9B, two-byte item counter.
        const id=Buffer.from([3,0x9b,0,0]);
        id.writeUInt16BE(++this.count&65535,2);
        const metadata=[];
        // Only a complete file has a known length. Live audio runs until
        // the foreground owner closes the stream.
        if(size)metadata.push({key:'FILE_SIZE',value:{numeric:size}});
        metadata.push({key:'ITEM_ID',value:{id:Buffer.from(id)}},
            {key:'FILE_NAME',value:{stringValue:location}});
        const deadline=Date.now()+(this.o.waitMs||3500);
        this.submitted=true;
        for(;;){
            const reply=await this.call('createPlaylist',{token,newPlaylist:[{id,pos:1,metadata}]});
            this.check(intent);
            if(success(reply))break;
            if(!reply||reply.dynMediaPlayerError!=='CONNECTION_STATE_NOT_VALID'||Date.now()>=deadline)throw Error('audio-playlist-refused');
            await sleep(200);this.check(intent);
        }
        // BMW can acknowledge the playlist before its first item is ready.
        const until=Date.now()+(this.o.waitMs||1200);
        for(;;){
            const start=await this.call('setCurrentItemPositionAndTime',{token,newPosition:1,newTimeElapsed:0});
            this.check(intent);
            if(!start||!start.dynMediaPlayerError||success(start))return;
            if(start.dynMediaPlayerError!=='CONNECTION_STATE_NOT_VALID'||Date.now()>=until)throw Error('audio-playlist-refused');
            await sleep(150);this.check(intent);
        }
    }
    async startLive(intent,preferPath){
        this.started=true;
        let route;
        try{route=await this.o.start(preferPath);}
        catch(e){throw Error('audio-output-unavailable');}
        this.check(intent);
        if(!route||route.route!=='mgu-dynamic'||!(route.playerPath||route.streamURL))throw Error('audio-output-unavailable');
        const local=!!route.playerPath;
        await this.play(intent,route.playerPath||route.streamURL);
        const until=Date.now()+(this.o.waitMs||(local?1800:3500));
        do{
            const reading=await this.o.reading();this.check(intent);
            if(reading){
                this.preferPath=local;
                return this.report('connected');
            }
            await sleep(this.o.pollMs||100);this.check(intent);
        }while(Date.now()<until);
        throw Error('audio-stream-unread');
    }
    acquire(){
        const intent=this.intent;
        return this.task(async()=>{
            this.check(intent);
            if(this.token&&this.status.connected)return this.status;
            this.report('connecting');
            try{
                await this.focus(intent);
                const local=this.preferPath!==false;
                try{return await this.startLive(intent,local);}
                catch(e){
                    this.check(intent);
                    if(!['audio-stream-unread','audio-playlist-refused','audio-output-unavailable'].includes(e.message))throw e;
                    // Retain focus while trying the other transport. Never
                    // stream to two players or reopen after a release.
                    await this.clearOutput();this.check(intent);
                    return await this.startLive(intent,!local);
                }
            }catch(e){
                await this.disconnect();this.report(e.message);throw e;
            }
        });
    }
    testFile(){
        const intent=this.intent;
        return this.task(async()=>{
            this.check(intent);
            if(this.token)throw Error('audio-source-busy');
            this.report('connecting');
            try{
                await this.focus(intent);
                // The packaged, fixed test sound is the only regular file
                // this diagnostic can place on the vehicle playlist.
                await this.play(intent,'/var/opt/mgu-browser/current/id8-tone.m4a',8840);
                for(let tick=0;tick<20;tick++){await sleep(100);this.check(intent);}
            }finally{await this.disconnect();this.report('idle');}
        });
    }
    async clearOutput(){
        if(this.started){this.started=false;try{await this.o.stop();}catch(e){}}
        if(this.submitted){
            this.submitted=false;
            await this.call('createPlaylist',{token:this.token,newPlaylist:[]}).catch(()=>{});
        }
    }
    async disconnect(){
        clearInterval(this.timer);
        await this.clearOutput();
        const token=this.token;this.token=null;
        if(token)await this.call('releaseAudioFocus',{token}).catch(()=>{});
    }
    release(){
        ++this.intent;clearInterval(this.timer);
        return this.task(async()=>{await this.disconnect();this.lost=false;return this.report('idle');});
    }
}
module.exports=DynamicAudio;
module.exports.unitDescriptor=unitDescriptor;
