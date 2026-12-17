'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),zlib=require('zlib');
const Browser=require('../src/browser_session'),PNG=require('../src/png_frame');
const jpeg='/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABgEBAQAAAAAAAAAAAAAAAAAABgcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCLAFF/f//Z';
function png(){
    const chunk=(name,data)=>{const type=Buffer.from(name),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(PNG.crc(Buffer.concat([type,data])));return Buffer.concat([head,type,data,tail]);};
    const header=Buffer.alloc(13);header.writeUInt32BE(1);header.writeUInt32BE(1,4);header[8]=8;header[9]=2;
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',zlib.deflateSync(Buffer.from([0,255,0,0]))),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(check){for(let i=0;i<100;i++){if(check())return;await pause(10);}assert.fail('Frame did not recover after downstream pressure cleared');}
function make(){
    let ready=false;
    const b=new Browser({gate:{check:()=>({allowed:true})},frameReady:()=>ready,frameInterval:5});
    const ack=[],frames=[],faults=[];b.pipe={closed:false,send:async(method,p)=>{if(method==='Page.screencastFrameAck')ack.push(p.sessionId);},close(){this.closed=true;}};
    b.session='page';b.on('frame',f=>frames.push(f));b.on('fault',e=>faults.push(e));
    return {b,ack,frames,faults,release:()=>{ready=true;},valid:b.performance.codec==='jpeg-native'?jpeg:png()};
}
function send(b,id,data){b.screencastFrame({sessionId:'page',params:{sessionId:id,data}});}

test('Slow frontend holds only the latest compressed frame and recovers without a new Chromium frame',async()=>{
    const {b,ack,frames,faults,release,valid}=make();
    try{
        send(b,1,'not an image');await pause(15);
        assert.equal(b.performance.encodedBytes,0,'Congestion must defer even base64 decoding');assert.equal(frames.length,0);assert.equal(faults.length,0);
        send(b,2,'also not an image');send(b,3,valid);
        assert.deepEqual(ack,[],'Holding in-flight credits keeps Chromium from encoding frames during the backlog');
        await pause(15);assert.equal(b.performance.frames,0);release();
        await until(()=>frames.length===1);
        assert.deepEqual(ack,[1,2,3]);assert.equal(b.performance.dropped,2);assert.equal(b.performance.frames,1);assert.equal(faults.length,0);assert.equal(b.pendingFrame,null);
        assert(frames[0].rgba[0]>200&&frames[0].rgba[1]<30,'Latest real image decoded after pressure clears');
    }finally{b.destroy();}
});

test('An obscured page keeps Chromium credits available and decodes only the final picture on return',async()=>{
    const {b,ack,frames,valid,release}=make();
    b.options.keepFrameCurrent=()=>true;
    try{
        for(let i=1;i<=7;i++)send(b,i,i===7?valid:'never decode this');
        assert.deepEqual(ack,[1,2,3,4,5,6]);assert.equal(b.performance.encodedBytes,0);
        release();b.frontendDrained();
        await until(()=>frames.length===1);
        assert.equal(b.performance.frames,1);assert.deepEqual(ack,[1,2,3,4,5,6,7]);
    }finally{b.destroy();}
});
test('An explicit center hold waits for the resume message with no timer or idle browser polls',async()=>{
    const {b,ack,frames,valid,release}=make();
    try{
        assert(!b.watch&&!b.mediaWatch);
        b.options.frameHeld=()=>true;
        send(b,1,'superseded');send(b,2,valid);
        assert(b.waitingForFrontend&&!b.frameTimer);
        assert.equal(b.performance.encodedBytes,0);
        b.options.frameHeld=()=>false;
        release();b.frontendDrained();
        await until(()=>frames.length===1);
        assert.deepEqual(ack,[1,2]);
        assert.equal(b.performance.frames,1);
    }finally{b.destroy();}
});
test('A static minimized tab repaints on return even if a menu still covers it',async()=>{
    const {b,ack,frames,valid,release}=make();
    let hidden=false;
    b.options.frameHeld=()=>hidden;
    b.options.frameReady=()=>!hidden;
    try{
        release();send(b,1,valid);await until(()=>frames.length===1&&!b.decoding);
        hidden=true;b.frontendDrained(true);
        assert(b.waitingForFrontend&&!b.frameTimer);
        hidden=false;b.frontendDrained();
        await until(()=>frames.length===2);
        assert.equal(frames[1],frames[0]);assert.equal(b.performance.frames,1);
        assert.deepEqual(ack,[1]);
    }finally{b.destroy();}
});
test('A held old-page frame cannot be emitted after navigation',async()=>{
    const {b,ack,frames,faults,release,valid}=make();
    try{send(b,1,valid);b.pageGeneration++;release();await until(()=>ack.length===1);await pause(10);assert.equal(frames.length,0);assert.equal(faults.length,0);assert.equal(b.performance.encodedBytes,0);}
    finally{b.destroy();}
});

test('Identical compressed frames reuse pixels and a new document decodes its own frame',async()=>{
    const {b,ack,frames,release,valid}=make();
    const remote=[];b.on('screencastJpeg',frame=>remote.push(frame));
    try{
        release();
        send(b,1,valid);await until(()=>frames.length===1);
        const firstBytes=b.performance.encodedBytes;
        send(b,2,valid);await until(()=>frames.length===2);
        assert.equal(frames[1],frames[0]);assert.equal(b.performance.frames,1);assert.equal(b.performance.encodedBytes,firstBytes);assert.equal(remote.length,1);
        b.pageGeneration++;
        send(b,3,valid);await until(()=>frames.length===3);
        assert.notEqual(frames[2],frames[0]);assert.equal(b.performance.frames,2);assert.equal(b.performance.encodedBytes,2*firstBytes);assert.equal(remote.length,2);assert.deepEqual(ack,[1,2,3]);
    }finally{b.destroy();}
});

test('Shutdown returns all held Chromium credits and cancels the pending frame',async()=>{
    const {b,ack,frames,release,valid}=make();send(b,1,valid);send(b,2,valid);b.destroy();release();await pause(20);
    assert.deepEqual(ack,[1,2]);assert.equal(b.pendingFrame,null);assert.equal(b.frameTimer,null);assert.equal(frames.length,0);
});

test('A socket drain wakes the pending frame before the backpressure timeout',async()=>{
    const {b,ack,frames,release,valid}=make();
    try{
        b.frameInterval=1000;b.lastDecodeStart=-10000;
        send(b,1,valid);send(b,2,valid);
        assert(b.frameTimer);release();b.frontendDrained();
        assert.deepEqual(ack,[1,2]);assert.equal(b.frameTimer,null);
        await until(()=>frames.length===1);
    }finally{b.destroy();}
});

test('Phone takeover sends encoded frames during iDrive backpressure and restores a static picture',async()=>{
    const {b,ack,frames,release,valid}=make(),phone=[];
    b.on('screencastJpeg',picture=>phone.push(picture));
    try{
        send(b,1,valid);
        b.setPhoneDisplay(true);
        await until(()=>phone.length===1&&!b.decoding);
        assert.equal(frames.length,0);assert.equal(b.performance.frames,0);
        assert.deepEqual(ack,[1]);
        b.setPhoneDisplay(false);release();b.frontendDrained();
        await until(()=>frames.length===1);
        assert(frames[0].rgba[0]>200);assert.deepEqual(ack,[1]);
        assert.equal(phone.length,1,'Handoff reuses the latest encoded picture');
    }finally{b.destroy();}
});

test('A busy socket after decode does not lose the last static frame or ACK it twice',async()=>{
    const {b,ack,frames,valid}=make();
    let ready=true;
    b.options.frameReady=()=>ready;
    try{
        send(b,10,valid);ready=false;
        await until(()=>b.waitingForFrontend);
        assert.equal(frames.length,0);assert.deepEqual(ack,[10]);
        ready=true;b.frontendDrained();
        await until(()=>frames.length===1);
        assert.equal(b.performance.frames,1);
        assert.deepEqual(ack,[10]);
    }finally{b.destroy();}
});

test('A paired phone behind a center menu gets compressed pictures without decoding for the hidden display',async()=>{
    const {b,ack,frames,valid,release}=make(),phone=[];
    let held=true;
    release();b.options.previewOnly=b.options.frameHeld=()=>held;
    b.on('screencastJpeg',picture=>phone.push(picture));
    try{
        send(b,1,valid);await until(()=>phone.length===1&&!b.decoding);
        const bytes=b.performance.encodedBytes;
        send(b,2,valid);await until(()=>ack.length===2&&!b.decoding);
        assert.equal(phone.length,1);assert.equal(frames.length,0);assert.equal(b.performance.frames,0);
        held=false;b.frontendDrained();
        await until(()=>frames.length===1);
        assert.equal(b.performance.frames,1);assert.equal(b.performance.encodedBytes,bytes);
        assert.deepEqual(ack,[1,2]);assert.equal(phone.length,1);
    }finally{b.destroy();}
});
