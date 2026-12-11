'use strict';

const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('fs'),net=require('net'),os=require('os'),path=require('path'),vm=require('vm');
const {once}=require('events');
const ClusterVideo=require('../src/cluster_video');
const {WIDTH,HEIGHT,ATLAS_BYTES,captureScript}=require('../src/cluster_video_source');

function videoContext(changes){
    const document={};
    class Video {}
    const video=Object.assign(new Video(),{ownerDocument:document,isConnected:true,readyState:2,videoWidth:640,videoHeight:360},changes);
    document.fullscreenElement=video;
    document.createElement=()=>({getContext:()=>({
        drawImage(element,x,y,w,h){assert.equal(element,video);assert.deepEqual([x,y,w,h],[0,0,WIDTH,HEIGHT]);},
        getImageData(){return {data:Buffer.alloc(WIDTH*HEIGHT*4)};}
    })});
    const location={href:'https://www.youtube.com/watch?v=fixture'};
    return {document,video,location,HTMLVideoElement:Video,URL,btoa};
}

test('Cluster capture selects a clear fullscreen YouTube video and uses the renderer’s YUV atlas',()=>{
    const atlas=vm.runInNewContext(captureScript,videoContext());
    const bytes=Buffer.from(atlas,'base64');
    assert.equal(bytes.length,ATLAS_BYTES);
    assert(bytes.subarray(0,WIDTH*HEIGHT).every(byte=>byte===16));
    assert(bytes.subarray(WIDTH*HEIGHT).every(byte=>byte===128));
    for(const changes of [{paused:true},{mediaKeys:{}},{srcObject:{}},{ended:true},{seeking:true}]){
        assert.equal(vm.runInNewContext(captureScript,videoContext(changes)),null);
    }
    const page=videoContext();
    page.document.fullscreenElement=null;
    assert.equal(vm.runInNewContext(captureScript,page),null);
    const foreign=videoContext();foreign.location.href='https://www.youtube.com.evil.example/watch?v=fixture';
    assert.equal(vm.runInNewContext(captureScript,foreign),null);
});

function packet(value){
    const data=Buffer.from(JSON.stringify(value));
    const header=Buffer.alloc(5);header.writeUInt32LE(data.length+1);header[4]=0x4a;
    return Buffer.concat([header,data]);
}

test('Cluster preview follows map host placement and discards frames after a hide or loss of Park', {timeout:6000},async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'beem-cluster-'));
    const socketPath=path.join(root,'render.sock'),messages=[];
    const controlPath=path.join(root,'ctl.sock'),holds=[];
    let parked=true,socket,controlPeer,ack=false,standalone=false,failed=0;
    const control=net.createServer(peer=>{
        controlPeer=peer;
        peer.write('{"ev":"status","map_held":0}\n');
        let buffer='';
        peer.on('data',chunk=>{
            buffer+=chunk;
            let nl;
            while((nl=buffer.indexOf('\n'))>=0){
                const cmd=JSON.parse(buffer.slice(0,nl));buffer=buffer.slice(nl+1);
                assert.equal(cmd.cmd,'hold-map');holds.push(cmd.on);
                if(cmd.on&&ack)peer.write('{"ev":"status","map_held":1}\n');
            }
        });
    });
    const controlReady=once(control,'listening');control.listen(controlPath);await controlReady;
    const renderer=net.createServer(peer=>{
        socket=peer;let input=Buffer.alloc(0);
        peer.on('data',data=>{
            input=Buffer.concat([input,data]);
            while(input.length>=5){
                const length=input.readUInt32LE(0);
                if(input.length<length+4)return;
                const type=input[4],body=input.subarray(5,4+length);
                input=input.subarray(4+length);
                if(type===0x4a){
                    const json=JSON.parse(body.toString());messages.push(json);
                    if(json.op==='status')peer.write(packet({ev:'status',text:'ok'}));
                    if(json.op==='hello'){
                        const hello=packet({ev:'hello',backend:'id7',targets:'map:1088x480,panel:1920x720,hud:800x480'});
                        peer.write(hello.subarray(0,4));peer.write(hello.subarray(4));
                    }
                }else messages.push({type,ref:body.readUInt32LE(0),rects:body.readUInt16LE(12),bytes:body.length-14});
            }
        });
    });
    const atlas=Buffer.alloc(ATLAS_BYTES).toString('base64');
    let captures=0,finishCapture,hold=false;
    const video=new ClusterVideo({socketPath,controlPath,standalone:()=>standalone,allowed:()=>parked,failed:()=>{failed++;parked=false;},
        capture:()=>{captures++;return hold?new Promise(resolve=>{finishCapture=resolve;}):atlas;}});
    const until=async predicate=>{
        const end=Date.now()+1500;
        while(!predicate()){
            if(Date.now()>end)throw Error('Timed out waiting for renderer event');
            await new Promise(resolve=>setTimeout(resolve,5));
        }
    };
    const host=(changes={})=>socket.write(packet(Object.assign({
        ev:'host',target:'map',into:'panel',shown:1,x:100,y:80,w:640,h:400,
    },changes)));
    const frames=()=>messages.filter(m=>m.type===0x46);
    t.after(()=>{video.stop();if(socket)socket.destroy();if(controlPeer)controlPeer.destroy();control.close();renderer.close();fs.rmSync(root,{recursive:true,force:true});});
    const listening=once(renderer,'listening');renderer.listen(socketPath);await listening;
    const timer=setInterval(()=>video.update(),10);
    t.after(()=>clearInterval(timer));
    await until(()=>video.targets);
    video.update();assert.equal(captures,0,'no capture without a host');
    host();
    await until(()=>holds.includes(1));
    assert.equal(frames().length,0,'no video while waiting for map_held');
    ack=true;controlPeer.write('{"ev":"status","map_held":1}\n');
    await until(()=>frames().length);
    const first=messages.find(m=>m.op==='layer');
    assert.deepEqual([first.target,first.hosted,first.x,first.y,first.w,first.h],['panel','map',100,100,640,360]);
    assert.equal(first.exclusive,0);assert.equal(first.contend,0);
    assert.deepEqual(frames()[0],{type:0x46,ref:1,rects:0,bytes:ATLAS_BYTES});
    host({x:310,y:44,w:320,h:180});
    await until(()=>messages.some(m=>m.op==='set'));
    assert.deepEqual(messages.find(m=>m.op==='set'),{op:'set',ref:1,x:310,y:44,w:320,h:180});
    hold=true;
    await until(()=>finishCapture);
    host({shown:0});
    await until(()=>messages.some(m=>m.op==='drop'));
    const beforeHide=frames().length;
    finishCapture(atlas);finishCapture=null;
    await until(()=>!video.inFlight);
    assert.equal(frames().length,beforeHide);
    await until(()=>holds.includes(0)&&video.targets);
    host({into:'hud',x:799});
    host({into:''});
    host({target:'widget'});
    hold=false;
    host({into:'hud',x:0,y:0,w:640,h:360});
    await until(()=>frames().length>beforeHide);
    assert.deepEqual(messages.filter(m=>m.op==='layer').map(m=>m.target),['panel','hud']);
    hold=true;
    await until(()=>finishCapture);
    const beforeDrive=frames().length,closed=once(socket,'close');
    parked=false;video.update();finishCapture(atlas);
    await closed;
    assert.equal(frames().length,beforeDrive);
    await until(()=>holds.filter(v=>v===0).length===2);
    assert.equal(failed,0);
    hold=false;parked=true;standalone=true;
    await until(()=>frames().length>beforeDrive);
    const slot=messages.filter(m=>m.op==='layer').pop();
    assert.deepEqual([slot.target,slot.hosted,slot.w,slot.h],['map','',853,480]);
    await until(()=>holds.filter(v=>v===1).length>=4);
    controlPeer.destroy();
    await until(()=>failed===1&&!video.socket);
    const afterLoss=frames().length;
    video.update();assert.equal(frames().length,afterLoss);
});

test('A busy or older map service keeps navigation and receives no hold command', {timeout:4000},async t=>{
    const MapOutputHold=require('../src/map_output_hold');
    const folder=fs.mkdtempSync(path.join(os.tmpdir(),'beem-map-owner-'));
    const controlPath=path.join(folder,'ctl.sock');
    let status,commands='';
    const server=net.createServer(peer=>{
        peer.on('data',data=>{commands+=data;});
        peer.end(JSON.stringify(status)+'\n');
    });
    t.after(()=>{server.close();fs.rmSync(folder,{recursive:true,force:true});});
    const listening=once(server,'listening');server.listen(controlPath);await listening;
    for(status of [{ev:'status',state:'error',reason:'busy'},{ev:'status',state:'showing'},{ev:'status',map_held:1}]){
        let lost;
        const loss=new Promise(resolve=>{lost=resolve;});
        const hold=new MapOutputHold(controlPath,lost);
        await loss;
        assert.equal(hold.ready(),false);
        hold.close();
    }
    assert.equal(commands,'');
});
