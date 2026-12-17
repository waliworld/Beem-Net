'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),net=require('net'),fs=require('fs'),os=require('os'),path=require('path');
const Client=require('../src/browser_client'),Channel=require('../src/ipc_protocol');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
test('Changing only website mode sends one preference update and preserves language',async()=>{
    const client=Object.create(Client.prototype),calls=[];
    client.channel={};client.request=async(op,args)=>calls.push([op,args]);
    await client.syncPreferences('en-GB',false,true);
    await client.syncPreferences('en-GB',false,true);
    await client.syncPreferences('en-GB',false,false);
    assert.deepEqual(calls,[['locale',{locale:'en-GB',tablet:true}],['contentBlocking',{enabled:false}],['locale',{locale:'en-GB',tablet:false}]]);
});
function bounded(event,target){return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{target.removeListener(event,done);reject(Error('Timed out waiting for '+event));},1000);function done(value){clearTimeout(timer);resolve(value);}target.once(event,done);});}
async function fixture(foregroundOnly=false){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-client-disconnect-')),socketPath=path.join(dir,'backend.sock'),sockets=new Set();let peer,serverChannel;
    const server=net.createServer(socket=>{peer=socket;sockets.add(socket);socket.on('close',()=>sockets.delete(socket));serverChannel=new Channel(socket);serverChannel.json({event:'ready'});});
    await new Promise(resolve=>server.listen(socketPath,resolve));const client=new Client({socketPath,foregroundOnly,gate:{check:()=>({allowed:true})}});
    if(!foregroundOnly)await bounded('ready',client);
    return {client,get peer(){return peer;},get channel(){return serverChannel;},async close(){client.destroy();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));fs.rmSync(dir,{recursive:true,force:true});}};
}

test('Minimize retains the connection and audio status, rejects hidden input, and Exit stops heartbeats',async()=>{
    const f=await fixture(),c=f.client,requests=[];
    let visible=true;
    c.gate.check=()=>({allowed:visible});
    f.channel.on('json',m=>{
        requests.push(m);
        if(m.id)f.channel.json({id:m.id,result:{connected:true}});
    });
    try{
        c.child=true;
        c.setMinimized(true);visible=false;c.state();
        await assert.rejects(c.request('tap',{x:10,y:10}));
        await assert.rejects(c.request('audioRoute',{enabled:true}));
        await assert.rejects(c.clusterVideoFrame('other'));
        assert((await c.request('audioStatus')).connected);
        assert(c.child&&requests.some(m=>m.op==='state'&&m.minimized&&m.allowed));
        visible=true;c.setMinimized(false);
        await c.request('tap',{x:1,y:1});
        await c.stop('Exit',true);c.setForeground(false);
        assert.equal(requests.filter(m=>m.op==='tap').length,1);
        assert(requests.some(m=>m.op==='stop'&&m.exit));
        assert(!c.child&&!c.timer&&!c.retry&&!c.channel&&!c.socket&&!c.pending.size);
    }finally{await f.close();}
});
test('A committed tab switch releases the knob before the old response and preserves other replies',async()=>{
    const f=await fixture(),c=f.client,requests=[];
    f.channel.on('json',message=>{if(message.id)requests.push(message);});
    try{
        const first=c.focusPage(1),queued=c.pressPage(),status=c.request('privacyStatus');
        await turn();await turn();
        c.receive({event:'tabSelected',value:{id:'second'}});
        const next=c.focusPage(2);
        for(let i=0;i<30&&requests.length<3;i++)await turn();
        assert.deepEqual(requests.map(r=>r.op),['privacyStatus','pageFocus','pageFocus']);
        assert((await first).cancelled&&(await queued).cancelled);
        for(const r of requests)f.channel.json({id:r.id,result:{value:r.delta||'status'}});
        assert.equal((await next).value,2);assert.equal((await status).value,'status');
    }finally{await f.close();}
});
test('An established backend disconnect clears state and emits one blocked event before retry',async()=>{
    const f=await fixture(),c=f.client,events=[];
    try{
        c.child=true;c.surface={rgba:Buffer.alloc(64)};c.controllerFullscreen=true;c.scrollRest=45;
        const pending=c.request('network'),rejected=assert.rejects(pending,/Browser-Dienst getrennt/);
        const focus=c.focusPage(1);await turn();const queued=c.focusPage(2),press=c.pressPage();
        c.on('blocked',reason=>{events.push(reason);assert.equal(c.channel,null);assert.equal(c.child,null);assert.equal(c.surface,null);assert.equal(c.controllerFullscreen,undefined);assert.equal(c.scrollRest,0);assert.equal(c.pending.size,0);assert.equal(c.controllerQueue.length,0);});
        const blocked=bounded('blocked',c);f.peer.destroy();assert.equal(await blocked,'Browser-Dienst getrennt');await rejected;
        assert((await Promise.all([focus,queued,press])).every(result=>result.cancelled),'Old controller intent must be cancelled before frontend release handlers');
        await turn();await turn();assert.deepEqual(events,['Browser-Dienst getrennt']);assert(c.retry,'Existing reconnect retry remains armed');
    }finally{await f.close();}
});

test('Initial missing backend retries without reporting an established browser as blocked',async()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-client-absent-')),events=[];
    const c=new Client({socketPath:path.join(dir,'missing.sock'),gate:{check:()=>({allowed:true})}});c.on('blocked',value=>events.push(value));
    try{const diagnostic=await bounded('diagnostic',c);assert.match(diagnostic,/ENOENT/);for(let i=0;i<10&&!c.retry;i++)await turn();assert(c.retry);assert.deepEqual(events,[]);assert.equal(c.channel,null);}
    finally{c.destroy();fs.rmSync(dir,{recursive:true,force:true});}
});

test('Foreground client sleeps before first use and drops its surface and heartbeat between visits',async()=>{
    const f=await fixture(true),c=f.client;
    try{
        assert(!f.peer&&!c.socket&&!c.timer);
        for(let i=0;i<2;i++){
            const ready=bounded('ready',c);c.setForeground(true);c.setForeground(true);await ready;
            assert(c.channel&&c.timer);c.surface=Buffer.alloc(2048);
            const closed=bounded('close',f.peer);c.setForeground(false);await closed;await turn();
            assert(!c.timer&&!c.socket&&!c.channel&&!c.retry&&!c.surface);
        }
    }finally{await f.close();}
});

test('Intentional client destruction stays quiet and does not schedule reconnect',async()=>{
    const f=await fixture(),c=f.client,events=[];c.on('blocked',value=>events.push(value));
    try{const closed=bounded('close',c.channel.socket);c.destroy();await closed;await turn();assert.deepEqual(events,[]);assert.equal(c.channel,null);assert.equal(c.child,null);assert.equal(c.retry,undefined);}
    finally{await f.close();}
});

test('Warm navigation reapplies only changed preferences and retries failures on the live connection',async()=>{
    const c=Object.create(Client.prototype),calls=[];
    let fail=false;
    c.channel={};
    c.request=async(op,args)=>{calls.push([op,args]);if(op==='contentBlocking'&&fail)throw Error('interrupted');};
    await Promise.all([c.syncPreferences('en-GB',false),c.syncPreferences('en-GB',false)]);
    assert.deepEqual(calls.map(c=>c[0]),['locale','contentBlocking']);
    calls.length=0;
    await c.syncPreferences('en-GB',false);
    assert.equal(calls.length,0);
    fail=true;
    await assert.rejects(c.syncPreferences('de',true),/interrupted/);
    fail=false;
    await c.syncPreferences('de',true);
    assert.deepEqual(calls.map(c=>c[0]),['locale','contentBlocking','contentBlocking']);
    calls.length=0;
    const stale=c.syncPreferences('fr',true);
    c.channel={};
    await assert.rejects(stale,/getrennt/);
    await c.syncPreferences('de',true);
    assert.deepEqual(calls,[['locale',{locale:'de'}],['contentBlocking',{enabled:true}]]);
});
