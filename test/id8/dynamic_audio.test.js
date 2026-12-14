'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {setTimeout:delay}=require('node:timers/promises');
const DynamicAudio=require('../../src/id8_vehicle_audio');
const Stream=require('../../src/id8_audio_stream');
const manifest=require('../../apps/mgu_browser/app.json');

function fixture(overrides){
    const calls=[],states=[];
    const signals={
        async proxy(iface,instance){
            assert.equal(instance,'DynamicMediaPlayerTempMedia');
            assert.equal(manifest.signals[iface]._instances,instance);
            return iface;
        },
        async call(iface,name,args){
            assert(manifest.signals[iface]._methods.includes(name));
            calls.push({name,args});
            if(name!=='getAudioFocus')assert.equal(args.token,93);
            return {dynMediaPlayerError:'OK',token:93};
        }
    };
    const o=Object.assign({signals,visible:()=>true,waitMs:30,beatMs:10,pollMs:5,
        start:async()=>({route:'mgu-dynamic',streamURL:'http://127.0.0.1:4040/private.wav'}),
        reading:async()=>true,stop:async()=>calls.push({name:'stop'}),
        onStatus:state=>states.push(state)},overrides);
    return {calls,states,o,audio:new DynamicAudio(o)};
}
test('iDrive 8 owns one focus, keeps it alive and releases only its own playlist',async t=>{
    const {audio,calls}=fixture();
    t.after(()=>audio.release());
    await Promise.all([audio.acquire(),audio.acquire()]);
    assert(audio.status.connected);
    assert.equal(calls.filter(c=>c.name==='getAudioFocus').length,1);
    assert.deepEqual(calls[0].args,{clientId:'mgu_browser',clientName:'Beem-Net',timeOutHeartBeatTimer:0});
    const item=calls.find(c=>c.name==='createPlaylist').args.newPlaylist[0];
    assert.equal(item.id.toString('hex'),'039b0001');
    assert.equal(item.pos,1);
    assert.deepEqual(item.metadata[0].value.id,item.id);
    assert.equal(item.metadata[1].value.stringValue,'http://127.0.0.1:4040/private.wav');
    assert.deepEqual(calls.find(c=>c.name==='setCurrentItemPositionAndTime').args,{token:93,newPosition:1,newTimeElapsed:0});
    await delay(35);
    assert(calls.some(c=>c.name==='heartBeat'));
    await audio.release();
    assert.deepEqual(calls.slice(-3).map(c=>c.name),['stop','createPlaylist','releaseAudioFocus']);
    assert.deepEqual(calls[calls.length-2].args.newPlaylist,[]);
    const count=calls.length;await delay(20);assert.equal(calls.length,count);
});
test('iDrive 8 waits for the player and never clears another provider’s playlist after restart',async t=>{
    const {audio,o,calls}=fixture({beatMs:1000,waitMs:1000});
    t.after(()=>audio.release());
    let changed;
    const listening=new Promise(resolve=>{
        o.signals.onAvailable=async(proxy,notify)=>{changed=notify;notify(false);resolve();};
    });
    const pending=audio.acquire();
    await listening;
    assert.deepEqual(calls,[]);
    changed(true);await pending;
    assert(audio.status.connected);
    const before=calls.length;
    changed(false);changed(true);
    await audio.serial;
    assert.equal(audio.status.reason,'audio-route-interrupted');
    assert.deepEqual(calls.slice(before).map(c=>c.name),['stop']);
    await audio.release();await audio.acquire();
    assert(audio.status.connected);
});

test('A successful playlist with no reader never reports a speaker connection',async()=>{
    const {audio,calls,states}=fixture({reading:async()=>false});
    await assert.rejects(audio.acquire(),/audio-stream-unread/);
    assert(!states.some(s=>s.connected));
    assert.equal(calls.at(-1).name,'releaseAudioFocus');
});
test('Releasing during a pending player request returns late focus without opening audio',async()=>{
    const {audio,o,calls}=fixture();
    let resolve;const pending=new Promise(r=>{resolve=r;});
    const call=o.signals.call;
    o.signals.call=async(p,m,a)=>m==='getAudioFocus'?pending:call(p,m,a);
    const acquire=assert.rejects(audio.acquire(),/audio-not-visible/);
    await delay(5);
    const release=audio.release();
    resolve({dynMediaPlayerError:'OK',token:93});
    await Promise.all([acquire,release]);
    assert.equal(calls.at(-1).name,'releaseAudioFocus');
    assert(!calls.some(c=>c.name==='stop'));
    assert(!audio.status.owned);
});
test('Losing the player reader stops the local stream and relinquishes focus',async()=>{
    const {audio,o,calls}=fixture();
    await audio.acquire();o.reading=async()=>false;
    await delay(45);
    assert.equal(audio.status.reason,'audio-route-interrupted');
    assert.equal(calls.at(-1).name,'releaseAudioFocus');
    await assert.rejects(audio.acquire(),/audio-route-interrupted/);
    await audio.release();
});
test('The live audio source accepts only a private local player and closes its reader',async t=>{
    const stream=new Stream();t.after(()=>stream.close());await stream.listen();
    assert.match(stream.url,/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\.wav$/);
    const get=(url,headers={})=>new Promise((resolve,reject)=>http.get(url,{headers},resolve).on('error',reject));
    assert.equal((await get(stream.url+'x')).statusCode,404);
    assert.equal((await get(stream.url,{Origin:'https://example.net'})).statusCode,404);
    assert.equal((await get(stream.url,{Host:'example.net'})).statusCode,404);
    assert(!stream.connected());
    const res=await get(stream.url);
    const chunks=[];res.on('data',b=>chunks.push(b));
    assert.equal((await get(stream.url)).statusCode,409);
    stream.write(Buffer.alloc(3840,9));assert(stream.connected());
    for(let i=0;i<50&&Buffer.concat(chunks).length<3884;i++)await delay(10);
    const wav=Buffer.concat(chunks);
    assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),48000);
    assert.equal(wav.readUInt16LE(22),2);assert.equal(wav.readUInt16LE(34),16);
    assert.deepEqual(wav.subarray(44),Buffer.alloc(3840,9));
    stream.close();assert(!stream.connected());
    await assert.rejects(get(stream.url));
});

test('MainApp 21 can supply the player descriptor when the Store did not generate one',()=>{
    const descriptor={instances:['DynamicMediaPlayerTempMedia'],methods:['getAudioFocus','createPlaylist']};
    const io={
        readdirSync:path=>path.endsWith('/someip')?['Other.json','de_bmw_DynamicMediaPlayer.json']:[],
        lstatSync:()=>({uid:0,mode:0o644,size:2048,isFile:()=>true}),
        readFileSync:file=>{assert.equal(file,'/usr/lib/oap-mainapp21/src-gen/someip/de_bmw_DynamicMediaPlayer.json');return JSON.stringify(descriptor);}
    };
    assert.deepEqual(DynamicAudio.unitDescriptor(io),descriptor);
    io.lstatSync=()=>({uid:0,mode:0o666,size:2048,isFile:()=>true});
    assert.equal(DynamicAudio.unitDescriptor(io),null);
    io.lstatSync=()=>({uid:1000,mode:0o644,size:2048,isFile:()=>true});
    assert.equal(DynamicAudio.unitDescriptor(io),null);
});
