'use strict';
// Run on Linux with sandboxed Chromium and a built audio-bridge. The mock
// BMW player reads the actual WAV stream, including the Chromium test tone.
// MGU_AUDIO_BRIDGE=... MGU_TEST_CHROMIUM=... node test/id8/chromium_audio_smoke.js
const assert=require('node:assert/strict');
const fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path');
const {once}=require('node:events');
const Browser=require('../../src/browser_session');
const DynamicAudio=require('../../src/id8_vehicle_audio');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'beem-id8-tone-'));
const binary=process.env.MGU_AUDIO_BRIDGE;
const loader=process.env.MGU_AUDIO_LOADER||['/lib64/ld-linux-x86-64.so.2','/lib/ld-linux-x86-64.so.2'].find(name=>fs.existsSync(name));
const browser=new Browser({binary:process.env.MGU_TEST_CHROMIUM||'/usr/bin/chromium',
    vehicleAudio:{binary,loader,dynamic:true},gate:{check:()=>({allowed:true})},profileRoot:root});
const chunks=[],loopback=process.argv.includes('--loopback');
let url,response,focus=false;
const player=new DynamicAudio({
    visible:()=>true,onStatus:()=>{},start:preferPath=>browser.audioRoute(true,preferPath),
    stop:()=>browser.audioRoute(false),reading:()=>browser.audioStatus().routeAvailable,
    signals:{
        proxy:async(name,instance)=>instance,
        call:async(instance,method,args)=>{
            assert.equal(instance,'DynamicMediaPlayerTempMedia');
            const result={dynMediaPlayerError:'OK'};
            if(method==='getAudioFocus'){focus=true;return {...result,token:19};}
            assert.equal(args.token,19);
            if(method==='createPlaylist'&&args.newPlaylist.length){
                url=args.newPlaylist[0].metadata.find(field=>field.key==='FILE_NAME').value.stringValue;
                if(url.startsWith('/')){
                    assert.match(url,/^\/dev\/shm\/beem-audio-[A-Za-z0-9]{6}\/[a-f0-9]{32}\.wav$/);
                    assert(fs.lstatSync(url).isFIFO());
                    assert.equal(fs.statSync(path.dirname(url)).mode&0o777,0o711);
                }else assert.equal(new URL(url).hostname,'127.0.0.1');
            }else if(method==='setCurrentItemPositionAndTime'){
                if(url.startsWith('/')){
                    if(loopback)return {dynMediaPlayerError:'BAD_ARGUMENT'};
                    response=fs.createReadStream(url);
                    await once(response,'open');
                }else{
                    [response]=await once(http.get(url),'response');
                    assert.equal(response.statusCode,200);
                }
                response.on('data',chunk=>chunks.push(chunk));
            }else if(method==='releaseAudioFocus')focus=false;
            return result;
        }
    }
});

async function check(){
    assert(binary,'Set MGU_AUDIO_BRIDGE to a compiled helper');
    await browser.start('');
    assert.equal(browser.audioStatus().bridgeReady,true);
    assert.equal(browser.audioStatus().routeAvailable,false);
    await player.acquire();
    assert(focus&&player.status.connected);
    assert.equal(browser.audioStatus().transport,loopback?'loopback':'pipe');
    assert.equal(browser.audioStatus().speakerVerified,false);
    assert(!JSON.stringify(browser.audioStatus()).includes(url));
    assert((await browser.audioTest()).generated);
    assert(browser.audioStatus().pcmActive);
    const finished=once(response,'close').catch(error=>{
        // A continuous WAV response has no end chunk on player release.
        if(error.code!=='ECONNRESET')throw error;
    });
    await player.release();
    await finished;
    if(!loopback)assert(!fs.existsSync(path.dirname(url)));
    assert(!focus&&!browser.audioStatus().routeAvailable);
    const wav=Buffer.concat(chunks);
    assert.equal(wav.toString('ascii',0,4),'RIFF');
    assert.equal(wav.readUInt32LE(24),48000);
    assert.equal(wav.readUInt16LE(22),2);
    const samples=wav.subarray(44);
    assert(samples.length>96000&&samples.length%4===0);
    let rising=0;
    for(let offset=4;offset<samples.length;offset+=4){
        if(samples.readInt16LE(offset-4)<=0&&samples.readInt16LE(offset)>0)rising++;
    }
    assert(rising>330&&rising<500,'expected a one-second 440 Hz tone, got '+rising+' positive crossings');
    console.log('Chromium → native PCM → mock iDrive 8 player via '+(loopback?'fallback':'pipe')+' passed ('+rising+' positive crossings).');
}
check().finally(async()=>{
    if(response)response.destroy();
    await player.release();
    browser.destroy();await browser.closing;
    fs.rmSync(root,{recursive:true,force:true});
}).catch(error=>{console.error(error);process.exitCode=1;});
