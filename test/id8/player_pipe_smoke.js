'use strict';
// Run against files/ from the actual Store runtime, without requiring a BMW
// or a browser. Native audio must be readable and bounded before publishing.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {setTimeout:delay}=require('node:timers/promises');
const root=path.resolve(process.argv[2]);
const AudioBridge=require(path.join(root,'backend/browser_audio_bridge'));
const binary=path.join(root,'audio-bridge');
const loader=['/lib64/ld-linux-x86-64.so.2','/lib/ld-linux-x86-64.so.2'].find(name=>fs.existsSync(name));
const bridge=new AudioBridge({dynamic:true,binary,loader});
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'beem-player-check-'));

async function until(check){
    const end=Date.now()+3000;
    do{
        if(check())return;
        await delay(10);
    }while(Date.now()<end);
    throw Error('Audio helper did not reach the expected state');
}
async function check(){
    const tone=fs.readFileSync(path.join(root,'id8-tone.m4a'));
    assert.deepEqual(tone,fs.readFileSync(path.join(__dirname,'../../assets/id8-tone.m4a')));
    await bridge.start(profile);
    // On Linux each expired 10 ms poll causes another voluntary context switch.
    const switches=()=>Number(fs.readFileSync('/proc/'+bridge.child.pid+'/status','utf8')
        .match(/^voluntary_ctxt_switches:\s+(\d+)/m)[1]);
    await delay(100);
    const idle=switches();
    await delay(300);
    assert(switches()-idle<=2,'A silent, disconnected helper should sleep');
    const fifo=path.join(profile,'mgu-audio/pcm.fifo');
    const writer=fs.openSync(fifo,fs.constants.O_WRONLY|fs.constants.O_NONBLOCK);
    try{
        fs.writeSync(writer,Buffer.alloc(1920,65));
        await until(()=>bridge.status().pcmActive);
        await until(()=>!bridge.status().pcmActive);
    }finally{fs.closeSync(writer);}
    const quiet=switches();
    await delay(300);
    assert(switches()-quiet<=2,'The helper must sleep again after sound stops');
    const route=await bridge.route(true,true);
    assert.equal(route.transport,'pipe');
    assert.equal(route.routeAvailable,false);
    assert(!JSON.stringify(bridge.status()).includes(route.playerPath));
    const reader=fs.openSync(route.playerPath,fs.constants.O_RDONLY|fs.constants.O_NONBLOCK);
    const input=fs.openSync(fifo,fs.constants.O_WRONLY|fs.constants.O_NONBLOCK);
    try{
        await delay(150);
        assert(!bridge.status().routeAvailable,'opening without consuming cannot confirm playback');
        const block=Buffer.alloc(8192),received=[];
        const pcm=Buffer.alloc(1920,65);
        let heard=false;
        await until(()=>{
            try{fs.writeSync(input,pcm);}catch(e){if(e.code!=='EAGAIN')throw e;}
            try{
                const n=fs.readSync(reader,block,0,block.length,null);
                if(n)received.push(Buffer.from(block.subarray(0,n)));
                if(n>=1920&&block.subarray(0,n).includes(pcm))heard=true;
            }catch(e){if(e.code!=='EAGAIN')throw e;}
            return heard&&bridge.status().routeAvailable;
        });
        const wav=Buffer.concat(received);
        assert.equal(wav.toString('ascii',0,4),'RIFF');
        assert.equal(wav.readUInt32LE(24),48000);
        assert.equal(wav.readUInt32LE(28),192000);
        assert.equal(wav.readUInt16LE(22),2);
        assert.equal(wav.readUInt16LE(34),16);
        await until(()=>!bridge.status().routeAvailable);
        await bridge.route(false);
        assert(!fs.existsSync(path.dirname(route.playerPath)));
        const next=await bridge.route(true,true);
        assert.notEqual(next.playerPath,route.playerPath);
        await bridge.stop();
        assert(!fs.existsSync(path.dirname(next.playerPath)));
    }finally{fs.closeSync(input);fs.closeSync(reader);}
    console.log('Store audio helper passed PCM, slow reader, path rotation and cleanup checks.');
}
check().finally(async()=>{
    await bridge.stop();
    fs.rmSync(profile,{recursive:true,force:true});
}).catch(error=>{console.error(error);process.exitCode=1;});
