'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const NativeMovie=require('../src/native_movie');
const {createSurface}=require('../src/movie_surface');
const {convert,drawMovie}=require('../src/native_image_bridge');

test('Movie rendering uses op 19 and stale recordings keep their surrounding commands',()=>{
    const buffer=new ArrayBuffer(11*4),u=new Uint32Array(buffer),f=new Float32Array(buffer);
    const recorder={n:2,u,f,_grow(){}},gpu={ready:true,native:true,movieCap:true};
    u.set([1,0]);
    assert.equal(drawMovie({gpu},recorder,'/dev/shm/mgu-video-fixture',10,15,400,225),true);
    u.set([1,42],recorder.n);
    const native=convert(u,true),floats=new Float32Array(native.buffer);
    assert.equal(native[2],19);
    assert.deepEqual(Array.from(floats.subarray(3,8)),[10,15,400,225,0]);
    assert.equal(native[8],702);
    assert.deepEqual(Array.from(convert(u)),[1,0,1,42]);
});

const tools='/usr/bin';
const canDecode=process.platform==='linux'&&['ffmpeg','ffprobe','mkfifo'].every(name=>fs.existsSync(path.join(tools,name)));

test('Paced MP4 playback writes successive I420 frames and audible-format PCM, then releases both', {skip:!canDecode,timeout:10000},async t=>{
    const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beem-movie-'));
    const input=path.join(folder,'fixture.mp4'),surface=createSurface(),samples=[];
    let allowed=true,reader,done,switched=false;
    const finished=new Promise(resolve=>{done=resolve;});
    const audio={open:false,async start(profile){
        const directory=path.join(profile,'mgu-audio');
        fs.mkdirSync(directory);
        const fifo=path.join(directory,'pcm.fifo');
        execFileSync('mkfifo',[fifo]);
        const sink=spawn('cat',[fifo],{stdio:['ignore','pipe','ignore']});
        reader=once(sink,'close');
        sink.stdout.on('data',chunk=>samples.push(chunk));
    },async route(enabled){this.open=enabled;},async stop(){this.open=false;if(reader)await reader;}};
    const movie=new NativeMovie({uid:process.getuid(),decoders:tools,decoderOwner:fs.statSync(tools).uid,work:folder,
        allowed:()=>allowed,openDownload:()=>({stream:fs.createReadStream(null,{fd:fs.openSync(input,'r')})}),
        audio,takeOver:async()=>{switched=true;},ended:done});
    t.after(async()=>{await movie.stop();surface.remove();fs.rmSync(folder,{recursive:true,force:true});});
    execFileSync(path.join(tools,'ffmpeg'),['-v','error','-f','lavfi','-i','testsrc2=size=160x90:rate=30',
        '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','1.2','-c:v','libx264','-threads','1',
        '-c:a','aac','-ac','2',input]);
    const token=surface.token;
    assert.deepEqual(await movie.prepare('fixture',token),{hasAudio:true});
    assert.equal(switched,true);
    assert.throws(()=>movie.play(token),/audio is unavailable/);
    await movie.route(token,true);
    const start=Date.now();
    movie.play(token);
    const observed=new Set();
    while(movie.active){
        const bytes=fs.readFileSync(surface.path),seq=bytes.readUInt32LE(16),slot=bytes.readUInt32LE(20);
        if(seq){
            assert.equal(bytes.readUInt32LE(0),0x4656474d);
            assert.equal(bytes.readUInt32LE(8),160);
            assert.equal(bytes.readUInt32LE(12),90);
            assert(slot<3);
            observed.add(seq);
        }
        await new Promise(resolve=>setTimeout(resolve,40));
    }
    assert.deepEqual(await finished,{token,error:''});
    assert(Date.now()-start>=1000,'decoder is paced during playback');
    assert(observed.size>=8,'renderer can observe frame publication during playback');
    assert(fs.readFileSync(surface.path).readUInt32LE(16)>=35);
    const pcm=Buffer.concat(samples);
    assert(pcm.length>=48000*4,'48 kHz stereo S16LE was delivered');
    assert(pcm.some(value=>value!==0),'decoded samples contain sound');
    assert.equal(audio.open,false);
    const second=createSurface();
    t.after(()=>second.remove());
    await movie.prepare('fixture',second.token);
    await movie.route(second.token,true);
    movie.play(second.token);
    while(!fs.readFileSync(second.path).readUInt32LE(16))await new Promise(resolve=>setTimeout(resolve,15));
    allowed=false;
    movie.watch();
    await movie.stop(second.token);
    assert.equal(movie.active,null);
    assert.equal(audio.open,false);
    await assert.rejects(movie.prepare('fixture',token),/playback is unavailable/);
});
