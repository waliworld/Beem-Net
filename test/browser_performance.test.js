'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {PassThrough}=require('stream'),EE=require('events');
const FrameDelta=require('../src/frame_delta'),Channel=require('../src/ipc_protocol'),CdpPipe=require('../src/cdp_pipe');
const {markDirty,dirtySince}=require('../src/native_image_bridge');
const {SecureBrowserData}=require('../src/secure_browser_data');
const Cookies=require('../src/browser_cookies');
const frame=(w,h,fill)=>({width:w,height:h,rgba:Buffer.alloc(w*h*4,fill||0)});

test('Frame delta sends full frames first, nothing for identical frames and only the changed band afterwards',()=>{
    const d=new FrameDelta(),a=frame(64,32,1);
    assert.deepEqual(d.diff(a),{y:0,rows:32,full:true});d.commit(a);
    assert.equal(d.diff(frame(64,32,1)),null);
    const b=frame(64,32,1);b.rgba.fill(9,10*64*4,13*64*4);
    assert.deepEqual(d.diff(b),{y:10,rows:3,full:false});
    // Not committed (dropped for backpressure): the next diff is still against `a`.
    const c=frame(64,32,1);c.rgba.fill(7,20*64*4,21*64*4);
    assert.deepEqual(d.diff(c),{y:20,rows:1,full:false});
    assert.deepEqual(d.diff(frame(32,32,1)).full,true);
});

test('Frame sender writes bands without concatenation and the client reassembles the surface',()=>{
    const socket=new PassThrough(),server=new Channel(socket);server.frameProtocol=2;let generation=5;
    const sender=FrameDelta.sender({owner:()=>server,allowed:()=>true,generation:()=>generation});
    const BrowserClient=require('../src/browser_client');
    const client=Object.assign(Object.create(BrowserClient.prototype),EE.prototype);EE.call(client);
    Object.assign(client,{gate:{check:()=>({allowed:true})},generation:5,channel:{json:m=>client.requested=m}});
    const received=[];client.on('frame',f=>received.push({dirty:f.dirty,rgba:Buffer.from(f.rgba)}));
    const reader=new Channel(new PassThrough());reader.on('frame',b=>client.frame(b));
    socket.on('data',d=>reader.receive(d));
    const a=frame(16,8,3);assert.equal(sender.send(a),true);
    assert.equal(sender.send(frame(16,8,3)),false,'identical frame is not sent');
    const b=frame(16,8,3);b.rgba.fill(200,2*16*4,4*16*4);assert.equal(sender.send(b),true);
    assert.deepEqual(received.map(r=>r.dirty),[{y:0,rows:8},{y:2,rows:2}]);
    assert.deepEqual(received[1].rgba,b.rgba);
    // A new foreground generation always starts with a full frame.
    generation=6;client.generation=6;const c=frame(16,8,3);c.rgba.fill(200,2*16*4,4*16*4);assert.equal(sender.send(c),true);
    assert.deepEqual(received[2].dirty,{y:0,rows:8});
    // A band for a surface the client does not have asks for a keyframe.
    client.surface=null;client.lastKeyframe=0;const d=frame(16,8,3);d.rgba.fill(1,0,16*4);sender.send(d);
    assert.deepEqual(client.requested,{op:'keyframe'});
});

test('Renderer upload covers the union of all versions since the last upload, else the full image',()=>{
    const im={ver:1,w:10,h:100};
    const record=require('module')._load;void record;
    im.dirtyLog=[];const push=(ver,y,rows)=>im.dirtyLog.push({ver,y,end:y+rows,w:10,h:100});
    push(2,10,5);push(3,40,2);push(4,12,1);im.ver=4;
    assert.deepEqual(dirtySince(im,1),{y:10,rows:32});
    assert.deepEqual(dirtySince(im,3),{y:12,rows:1});
    assert.equal(dirtySince(im,0),null,'version 1 was never logged');
    im.ver=5;assert.equal(dirtySince(im,3),null,'unlogged newer version forces full upload');
    assert.equal(typeof markDirty,'function');
});

test('A partial frame preserves bytes queued for the renderer and reuses the surface after release',()=>{
    const BrowserClient=require('../src/browser_client');
    const client=Object.create(BrowserClient.prototype);EE.call(client);
    let queued;
    Object.assign(client,{gate:{check:()=>({allowed:true})},generation:1,frameInFlight:rgba=>rgba===queued});
    const w=16,h=16,frame={width:w,height:h};
    const deliver=(y,rows,value)=>client.frame(Buffer.concat([FrameDelta.header(1,frame,{y,rows}),Buffer.alloc(w*rows*4,value)]));
    deliver(0,h,1);queued=client.surface.rgba;
    deliver(3,1,2);
    assert.equal(queued[3*w*4],1);
    assert.equal(client.surface.rgba[3*w*4],2);
    const current=client.surface.rgba;
    queued=null;
    deliver(4,1,3);
    assert.equal(client.surface.rgba,current);
    assert.equal(current[4*w*4],3);
});

test('CDP pipe parses messages split across many chunks and several messages per chunk',()=>{
    const input=new PassThrough(),output=new PassThrough(),pipe=new CdpPipe(input,output),events=[];
    pipe.on('event',e=>events.push(e));
    const big=JSON.stringify({method:'Page.screencastFrame',params:{data:'x'.repeat(300000)}});
    for(let at=0;at<big.length;at+=65536)pipe.receive(Buffer.from(big.slice(at,at+65536)));
    pipe.receive(Buffer.from('\0{"method":"A"}\0{"method":"B"}\0{"meth'));pipe.receive(Buffer.from('od":"C"}\0'));
    assert.deepEqual(events.map(e=>e.method),['Page.screencastFrame','A','B','C']);
    assert.equal(events[0].params.data.length,300000);
});

test('Cookies persist without the master password and survive a restart; deleting site data removes them',async()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-cookies-'));
    try{
        const store=new SecureBrowserData(root+'/protected');assert.equal((await store.status()).rememberSessions,true);
        const cookies=[{name:'consent',value:'yes',domain:'.example.org',path:'/',expires:Date.now()/1000+86400,secure:true,httpOnly:false,sameSite:'Lax',session:false,size:10},
            {name:'old',value:'x',domain:'.example.org',path:'/',expires:Date.now()/1000-10,session:false},
            {name:'sid',value:'abc',domain:'login.example.org',path:'/',expires:-1,session:true}];
        assert.equal(await store.saveCookies(cookies),true);
        assert(!fs.readFileSync(root+'/protected/cookies.bin').includes(Buffer.from('consent')));
        const again=new SecureBrowserData(root+'/protected');const loaded=await again.loadCookies();
        assert.deepEqual(loaded.map(c=>c.name),['consent','sid']);assert.equal(loaded[1].expires,undefined);assert.equal(loaded[0].size,undefined);
        // Restore via CDP in batches, skipping single bad cookies.
        const sent=[];const pipe={send:async(method,params)=>{sent.push(params.cookies.length);if(params.cookies.length>1)throw new Error('Invalid cookie fields');if(params.cookies[0].name==='sid')throw new Error('rejected');return {};}};
        const session={options:{profileStore:again}};Object.assign(session,Cookies);
        assert.equal(await session.restoreCookies(pipe),1);assert.deepEqual(sent,[2,1,1]);
        // Unchanged snapshots are not rewritten.
        session.cookieDigest=Cookies.digest(loaded);const snapshotPipe={closed:false,send:async()=>({cookies:loaded})};
        assert.equal(await session.snapshotCookies(snapshotPipe),false);
        await again.clear('sites');assert.equal(fs.existsSync(root+'/protected/cookies.bin'),false);
        // Turning "stay signed in" off is stored as an explicit version-2 choice.
        await again.configure({rememberSessions:false});assert.equal(new SecureBrowserData(root+'/protected').prefs.rememberSessions,false);
        assert.equal(await again.saveCookies(cookies),false);
    }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('Version-1 preferences with the old default turn cookie persistence on',async()=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-prefs-'));
    try{fs.mkdirSync(root+'/protected',{mode:0o700});fs.writeFileSync(root+'/protected/preferences.json',JSON.stringify({rememberSessions:false,rememberCache:true}),{mode:0o600});
        const store=new SecureBrowserData(root+'/protected');await store.ready;assert.deepEqual(store.prefs,{rememberSessions:true,rememberCache:true});
    }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('Old and new frontend/runtime combinations both show pictures during a Store update',()=>{
    const BrowserClient=require('../src/browser_client');
    const make=()=>{const c=Object.assign(Object.create(BrowserClient.prototype),EE.prototype);EE.call(c);Object.assign(c,{gate:{check:()=>({allowed:true})},generation:3,channel:{json:()=>{}}});return c;};
    // New runtime, frontend 0.12 (no protocol announcement): legacy full frames.
    const socket=new PassThrough(),server=new Channel(socket),parts=[];server.sendParts=(type,p)=>{parts.push(Buffer.concat(p));return true;};
    const sender=FrameDelta.sender({owner:()=>server,allowed:()=>true,generation:()=>3});
    sender.send(frame(16,16,9));assert.equal(parts[0].length,12+16*16*4,'legacy 12-byte header + full frame');
    // New frontend, runtime 0.12: accepts the legacy frame.
    const client=make(),seen=[];client.on('frame',f=>seen.push(f));client.frame(parts[0]);
    assert.equal(seen.length,1);assert.deepEqual(seen[0].dirty,{y:0,rows:16});
});

test('Frame comparison preserves exact dirty rows across block boundaries',()=>{
    const height=131,width=64,delta=new FrameDelta(),base=frame(width,height,0);
    delta.commit(base);
    for(const top of [0,1,31,32,65,130])for(const bottom of [top,Math.min(height-1,top+32),height-1]){
        const changed=frame(width,height,0);
        changed.rgba[top*width*4+1]=5;changed.rgba[(bottom+1)*width*4-1]=7;
        assert.deepEqual(delta.diff(changed),{y:top,rows:bottom-top+1,full:top===0&&bottom===height-1});
    }
});

test('Negotiated rectangular updates reduce pillarbox traffic and reconstruct exact pixels',()=>{
    const BrowserClient=require('../src/browser_client');
    const client=Object.create(BrowserClient.prototype);EE.call(client);
    let requests=0;
    Object.assign(client,{gate:{check:()=>({allowed:true})},generation:5,channel:{json(){requests++;}}});
    const socket=new PassThrough(),writer=new Channel(socket),reader=new Channel(new PassThrough());
    writer.frameProtocol=2;writer.frameRects=true;
    reader.on('frame',message=>client.frame(message));
    let bytes=0,last;
    socket.on('data',data=>{bytes+=data.length;reader.receive(data);});
    client.on('frame',picture=>{last=picture;});
    const width=768,height=288;
    const sender=FrameDelta.sender({owner:()=>writer,allowed:()=>true,generation:()=>5});
    const baseline=frame(width,height,10);
    assert(sender.send(baseline));
    assert.deepEqual(last.dirty,{y:0,rows:height});
    const next=frame(width,height,10),margin=96;
    for(let y=0;y<height;y++)next.rgba.fill(33,(y*width+margin)*4,((y+1)*width-margin)*4);
    bytes=0;assert(sender.send(next));
    assert.equal(bytes,8+28+(width-2*margin)*height*4);
    assert.deepEqual(last.dirty,{x:margin,y:0,w:width-2*margin,rows:height});
    assert.deepEqual(last.rgba,next.rgba);
    const bothEdges=frame(width,height,19);
    assert(sender.send(bothEdges));
    assert.deepEqual(last.dirty,{y:0,rows:height},'changed edges still receive a full picture');
    assert.deepEqual(last.rgba,bothEdges.rgba);
    writer.frameRects=false;assert(sender.send(baseline));assert(sender.send(next));
    assert.deepEqual(last.dirty,{y:0,rows:height},'older apps still receive ordinary row updates');
    assert.deepEqual(last.rgba,next.rgba);
    // A shape change or a missing client baseline needs a complete picture.
    writer.frameRects=true;assert(sender.send(baseline));client.surface=null;assert(sender.send(next));
    assert.equal(requests,1);
    sender.reset();assert(sender.send(next));assert.deepEqual(last.rgba,next.rgba);
});

test('Small animations, odd widths and sparse edge changes reconstruct every pixel',()=>{
    const Client=require('../src/browser_client'),client=Object.create(Client.prototype);
    EE.call(client);
    Object.assign(client,{gate:{check:()=>({allowed:true})},generation:1});
    let bytes=0,seen;
    client.on('frame',v=>{seen=v.rgba;});
    const writer={frameProtocol:2,frameRects:true,pending:()=>0,
        sendParts(type,parts){const msg=Buffer.concat(parts);bytes=msg.length;client.frame(msg);}};
    const sender=FrameDelta.sender({owner:()=>writer,allowed:()=>true,generation:()=>1});
    let seed=73;
    const rand=max=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%max;};
    for(const w of [64,65,71,127,960]){
        const h=67,picture=frame(w,h);
        assert(sender.send(frame(w,h)));
        const send=()=>{
            const snapshot={width:w,height:h,rgba:Buffer.from(picture.rgba)};
            seen=null;
            assert(sender.send(snapshot));
            assert(seen&&seen.equals(picture.rgba),'all changes delivered at width '+w);
        };
        // Keep each sender baseline immutable, as the decoder does.
        for(let y=4;y<36;y++)picture.rgba.fill(77,(y*w+12)*4,(y*w+44)*4);
        send();
        if(w===960)assert(bytes<0.1*w*32*4,'small animation skips both margins');
        for(let n=0;n<100;n++){
            const row=rand(h),x=rand(w);
            picture.rgba[(row*w+x)*4+rand(4)]^=1;
            if(n%3===0)picture.rgba[(rand(h)*w+(n%2?w-1:0))*4]^=2;
            if(n%5===0)picture.rgba[rand(picture.rgba.length)]^=4;
            send();
        }
    }
});

test('Packed video buffers are reusable only after the socket finishes writing the last part',()=>{
    const socket=new EE(),writes=[];
    Object.assign(socket,{cork(){},uncork(){},write(bytes,complete){writes.push({bytes,complete});return true;}});
    const writer=new Channel(socket);
    writer.frameProtocol=2;writer.frameRects=true;
    const sender=FrameDelta.sender({owner:()=>writer,allowed:()=>true,generation:()=>1,reuseBuffers:true});
    function send(fill){
        const picture=frame(128,64);
        for(let y=0;y<64;y++)picture.rgba.fill(fill,(128*y+32)*4,(128*y+96)*4);
        writes.length=0;
        assert(sender.send(picture));
        assert.equal(writes.length,3);
        assert(!writes[0].complete&&!writes[1].complete);
        return writes[2];
    }
    assert(!send(0).complete,'full frame storage belongs to the decoder');
    const first=send(1),second=send(2);
    assert(first.bytes.equals(Buffer.alloc(64*64*4,1)),'a pending write is untouched');
    second.complete();first.complete();
    const third=send(3);
    assert.equal(third.bytes,second.bytes,'latest completed buffer reused');
    assert(third.bytes.equals(Buffer.alloc(64*64*4,3)));
    sender.reset();
    third.complete();
    send(0);
    assert.notEqual(send(4).bytes,third.bytes,'late callbacks cannot restore buffers after a reset');
});

test('A single blocked write keeps a second picture out of the default send queue',()=>{
    let queued=0;
    const owner={pending:()=>queued,frameProtocol:2,sendParts(){queued=300000;}};
    const sender=FrameDelta.sender({owner:()=>owner,allowed:()=>true,generation:()=>1});
    assert(sender.send(frame(768,288,15)));
    assert.equal(sender.canSend(),false);
    assert.equal(sender.send(frame(768,288,22)),false);
    queued=0;
    assert(sender.send(frame(768,288,22)));
});

test('Wide video borders include chroma bleed, subtitle and edge changes on any row',()=>{
    const width=768,height=250;
    const writer={frameProtocol:2,frameRects:true,pending:()=>0,
        sendParts(type,parts){this.last=parts;}};
    const sender=FrameDelta.sender({owner:()=>writer,allowed:()=>true,generation:()=>1});
    const baseline=frame(width,height),next=frame(width,height);
    for(let row=0;row<height;row++)next.rgba.fill(31,(row*width+159)*4,(row*width+609)*4);
    assert(sender.send(baseline));assert(sender.send(next));
    assert(writer.last[1].length<=width*height*4*0.60);
    const again=frame(width,height);
    again.rgba[(139*width+8)*4]=85;
    again.rgba[(48*width+width-2)*4]=66;
    assert(sender.send(again));
    assert.deepEqual(writer.last[1],again.rgba);
});
