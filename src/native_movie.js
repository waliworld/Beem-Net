'use strict';

const fs=require('fs');
const path=require('path');
const {spawn}=require('child_process');
const {PassThrough}=require('stream');
const removeProfile=require('./remove_profile');
const {framePath,MovieFrames}=require('./movie_surface');
const {O_RDWR,O_NOFOLLOW,O_NONBLOCK}=fs.constants;
const SOURCE='/proc/self/fd/3';
const INPUT=['-protocol_whitelist','file,pipe','-enable_drefs','0','-use_absolute_path','0','-f','mov'];
const ENV={PATH:'/usr/bin:/bin',LANG:'C'};
const TICK_MS=10,PCM_BYTES=1920,DRAIN_MS=110;

function decoderOutput(source,bufferSize){
    const queue=new PassThrough({highWaterMark:bufferSize});
    queue.once('finish',()=>{queue.inputEnded=true;});
    return source.pipe(queue);
}

function bufferedBytes(queue){
    // Older head units run Node 8, before streams exposed readableLength.
    return queue.readableLength===undefined?queue._readableState.length:queue.readableLength;
}

function nowMs(){
    const time=process.hrtime();
    return time[0]*1000+time[1]/1e6;
}

function decoder(directory,name,owner){
    const binary=path.join(directory,name);
    try{
        const folder=fs.lstatSync(directory),file=fs.lstatSync(binary);
        if(folder.isDirectory()&&folder.uid===owner&&!(folder.mode&0o022)&&file.isFile()&&file.uid===owner&&!(file.mode&0o022)&&(file.mode&0o111))return binary;
    }catch(error){}
    throw new Error('Native movie decoder is unavailable');
}

function probe(session,binary){
    // Probing and playback both get the already-validated, seekable file.
    return new Promise((resolve,reject)=>{
        const args=['-v','error','-max_alloc','67108864','-probesize','2097152','-analyzeduration','2000000',...INPUT,
            '-show_entries','stream=index,codec_name,codec_type,codec_tag_string,width,height,sample_aspect_ratio:stream_disposition=attached_pic:stream_side_data=rotation',
            '-of','json',SOURCE];
        const child=session.probe=spawn(binary,args,{env:ENV,stdio:['ignore','pipe','ignore',session.input.stream.fd]});
        let output='',oversize=false;
        const timeout=setTimeout(()=>child.kill('SIGKILL'),5000);
        child.stdout.setEncoding('utf8');
        child.stdout.on('data',chunk=>{output+=chunk;if(output.length>32768){oversize=true;child.kill('SIGKILL');}});
        child.once('error',reject);
        child.once('close',code=>{
            clearTimeout(timeout);
            if(code!==0||oversize){reject(new Error('Could not read MP4'));return;}
            try{resolve(JSON.parse(output));}catch(error){reject(new Error('Could not read MP4'));}
        });
    });
}

function tracks(metadata){
    const streams=Array.isArray(metadata.streams)?metadata.streams:[];
    const video=streams.find(stream=>stream.codec_type==='video'&&!(stream.disposition&&stream.disposition.attached_pic));
    const audio=streams.find(stream=>stream.codec_type==='audio');
    if(!video||video.codec_name!=='h264'||!['avc1','avc3'].includes(video.codec_tag_string)||
        !Number.isInteger(video.width)||!Number.isInteger(video.height)||video.width<16||video.height<16||video.width>3840||video.height>2160||
        (audio&&(audio.codec_name!=='aac'||audio.codec_tag_string!=='mp4a'))||streams.some(stream=>['enca','encv'].includes(stream.codec_tag_string)))throw new Error('Select an unprotected H.264 MP4 with optional AAC audio');
    const [sarW,sarH]=String(video.sample_aspect_ratio||'').split(':').map(Number);
    const sar=sarW>0&&sarH>0?sarW/sarH:1;
    let w=video.width*sar,h=video.height;
    const rotation=(video.side_data_list||[]).find(item=>Number.isFinite(item.rotation));
    if(rotation&&Math.abs(rotation.rotation)%180===90)[w,h]=[h,w];
    const scale=Math.min(1,960/w,540/h);
    return {video:video.index,audio:audio?audio.index:null,width:Math.max(16,Math.floor(w*scale/2)*2),height:Math.max(16,Math.floor(h*scale/2)*2)};
}

class NativeMovie {
    constructor(options){this.options=options;this.active=null;}
    check(session){
        if(this.active!==session||session.cancelled||!this.options.allowed())throw new Error('Movie playback is unavailable');
    }
    async prepare(inputId,token){
        if(this.active)throw new Error('A movie is already open');
        const filename=framePath(this.options.uid,token);
        const owner=this.options.decoderOwner||0;
        const binary=decoder(this.options.decoders,'ffmpeg',owner),probeBinary=decoder(this.options.decoders,'ffprobe',owner);
        const input=this.options.openDownload(inputId);
        const session=this.active={token,input,binary,phase:'preparing'};
        session.preparation=this.open(session,filename,probeBinary);
        try{return await session.preparation;}
        catch(error){await this.stop(token);throw error;}
    }
    async open(session,filename,probeBinary){
        this.check(session);
        const stat=fs.lstatSync(filename);
        if(!stat.isFile())throw new Error('Invalid movie surface');
        session.fd=fs.openSync(filename,O_RDWR|O_NOFOLLOW|O_NONBLOCK);
        const opened=fs.fstatSync(session.fd);
        if(!opened.isFile()||opened.ino!==stat.ino||opened.dev!==stat.dev||opened.nlink!==1||opened.uid!==this.options.uid||
            opened.gid!==this.options.uid||opened.size!==0||(opened.mode&0o777)!==0o660)throw new Error('Invalid movie surface');
        const metadata=await probe(session,probeBinary);
        this.check(session);
        const track=session.track=tracks(metadata);
        if(track.audio!==null&&!this.options.audio)throw new Error('Vehicle audio is unavailable');
        session.writer=new MovieFrames(session.fd,track.width,track.height);
        await this.options.takeOver();
        this.check(session);
        if(track.audio!==null){
            session.profile=fs.mkdtempSync(path.join(this.options.work,'movie-'));
            await this.options.audio.start(session.profile);
            this.check(session);
            const fifo=path.join(session.profile,'mgu-audio','pcm.fifo');
            if(!fs.lstatSync(fifo).isFIFO())throw new Error('Vehicle audio is unavailable');
            // The helper owns the FIFO reader. Open without blocking so a
            // stalled route cannot block the backend heartbeat.
            session.pcm=fs.openSync(fifo,O_RDWR|O_NOFOLLOW|O_NONBLOCK);
        }
        session.phase='ready';
        return {hasAudio:track.audio!==null};
    }
    route(token,enabled,preferPath){
        const session=this.active;
        if(!session||session.token!==token||typeof enabled!=='boolean')throw new Error('Movie audio is unavailable');
        if(!enabled&&!session.profile)return Promise.resolve();
        this.check(session);
        if(!session.profile||session.phase==='preparing')throw new Error('Movie audio is unavailable');
        return this.options.audio.route(enabled,preferPath===true);
    }
    play(token){
        const session=this.active;
        if(!session||session.token!==token||session.phase!=='ready')throw new Error('Movie is not ready');
        this.check(session);
        const {audio,video,width,height}=session.track;
        if(audio!==null&&!this.options.audio.open)throw new Error('Vehicle audio is unavailable');
        const filter='scale='+width+':'+height+':out_color_matrix=bt709:out_range=tv,setsar=1,fps=30:start_time=0';
        const args=['-nostdin','-v','error','-max_alloc','67108864','-filter_threads','1','-threads','2',...INPUT,'-i',SOURCE,
            '-map','0:'+video,'-vf',filter,'-pix_fmt','yuv420p','-threads','1','-c:v','rawvideo','-f','rawvideo','pipe:1'];
        if(audio!==null)args.push('-map','0:'+audio,'-af','aresample=48000:async=1:first_pts=0','-ac','2','-c:a','pcm_s16le','-f','s16le','pipe:4');
        const child=session.child=spawn(session.binary,args,{env:ENV,stdio:['ignore','pipe','ignore',session.input.stream.fd,audio===null?'ignore':'pipe']});
        session.phase='playing';
        session.lastProgress=Date.now();
        const videoQueue=decoderOutput(child.stdout,session.writer.frameSize*6);
        const audioQueue=audio===null?null:decoderOutput(child.stdio[4],PCM_BYTES*26);
        const completed=new Promise(resolve=>child.once('close',resolve));
        session.completed=completed;
        const fail=()=>this.stop(token,'Could not play MP4');
        child.once('error',fail);
        child.stdout.once('error',fail);
        if(audioQueue)child.stdio[4].once('error',fail);
        let ticks=0,videoIndex=0,due=nowMs(),pcm=null,done=false,drain=0;
        completed.then(code=>{
            if(session.cancelled)return;
            if(code!==0)fail();else done=true;
        });
        session.clock=setInterval(()=>{
            if(session.cancelled)return;
            try{
                const now=nowMs(),size=session.writer.frameSize;
                if(now<due)return;
                if(done&&videoQueue.inputEnded&&!bufferedBytes(videoQueue)&&(!audioQueue||audioQueue.inputEnded&&!bufferedBytes(audioQueue))&&!pcm){
                    if(!drain)drain=now+DRAIN_MS;
                    if(now>=drain)this.stop(token,videoIndex?'':'Could not play MP4');
                    return;
                }
                if(!ticks&&bufferedBytes(videoQueue)<size&&!done)return;
                if(audioQueue&&!pcm){
                    const available=bufferedBytes(audioQueue);
                    if(available<PCM_BYTES&&!audioQueue.inputEnded)return;
                    pcm=available?audioQueue.read(Math.min(available,PCM_BYTES)):null;
                }
                if(pcm){
                    // A PCM tick fits inside PIPE_BUF. If the audio bridge
                    // has backed up, retain the tick and its matching video.
                    try{if(fs.writeSync(session.pcm,pcm)!==pcm.length)throw new Error('Incomplete PCM write');}
                    catch(error){if(error.code==='EAGAIN')return;throw error;}
                    pcm=null;
                    session.lastProgress=Date.now();
                }
                // Raw frames are normalized to 30 fps and audio to 480
                // samples per tick. Both advance on the same clock.
                const target=Math.floor(ticks*3/10);
                if(videoIndex<=target&&bufferedBytes(videoQueue)>=size){
                    let frame=videoQueue.read(size);
                    while(videoIndex<target&&bufferedBytes(videoQueue)>=size){frame=videoQueue.read(size);videoIndex++;}
                    session.writer.write(frame);
                    videoIndex++;
                    session.lastProgress=Date.now();
                }else if(videoQueue.inputEnded&&bufferedBytes(videoQueue)>0&&bufferedBytes(videoQueue)<size){fail();return;}
                ticks++;
                due=Math.max(due+TICK_MS,now-2*TICK_MS);
            }catch(error){fail();}
        },5);
    }
    watch(){
        const session=this.active;
        if(!session||session.cancelled)return;
        if(!this.options.allowed())this.stop(session.token);
        else if(session.phase==='playing'&&session.profile&&!this.options.audio.open)this.stop(session.token,'Vehicle audio was interrupted');
        else if(session.phase==='playing'&&Date.now()-session.lastProgress>8000)this.stop(session.token,'Movie decoder stopped responding');
    }
    stop(token,error=''){
        const session=this.active;
        if(!session||(token!==undefined&&session.token!==token))return Promise.resolve();
        if(session.closing)return session.closing;
        session.cancelled=true;
        if(session.clock)clearInterval(session.clock);
        if(session.probe&&!session.probe.killed&&session.probe.exitCode===null)session.probe.kill('SIGKILL');
        if(session.child){
            if(session.child.exitCode===null&&!session.child.killed)session.child.kill('SIGKILL');
            session.child.stdout.destroy();
            if(session.child.stdio[4])session.child.stdio[4].destroy();
        }
        session.closing=(async()=>{
            await session.preparation.catch(()=>{});
            if(session.completed)await session.completed;
            if(session.pcm!==undefined)fs.closeSync(session.pcm);
            if(session.profile){
                await this.options.audio.stop();
                removeProfile(session.profile,this.options.work,'movie-');
            }
            if(session.fd!==undefined)fs.closeSync(session.fd);
            session.input.stream.destroy();
        })().catch(()=>{error=error||'Could not clean up movie playback';}).then(()=>{
            this.active=null;
            this.options.ended({token:session.token,error});
        });
        return session.closing;
    }
}

module.exports=NativeMovie;
