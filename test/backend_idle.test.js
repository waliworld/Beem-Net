'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('vm'),fs=require('fs'),path=require('path'),EE=require('events');
const source=fs.readFileSync(path.join(__dirname,'../backend/server.js'),'utf8');
function fixture(){
    const timers=new Set(),intervals=new Set(),exits=[],noop=()=>{};
    let accept,browser,remote,closed=false,probes=0;
    const server={listen(addr,ready){assert.equal(addr.fd,4);ready();},close(){closed=true;}};
    const modules={
        fs:{existsSync:()=>false,writeFileSync:noop,unlinkSync:noop,symlinkSync:noop},
        net:{createServer(callback){accept=callback;return server;}},
        './peer_uid.node':{peerUid:fd=>fd},
        './browser_session':class extends EE{
            constructor(options){super();browser=this;this.options=options;this.wakes=0;}
            frontendDrained(restore){this.wakes++;this.restore=restore;}
            syncMediaWatch(minimized){this.minimized=minimized;}
            audioStatus(){return {connected:true};}
            audioRoute(enabled){this.route=enabled;}
            tap(){this.tapped=true;}
            stop(){this.child=null;}
        },
        './remote_control':{RemoteControl:class extends EE{
            constructor(){super();remote=this;}stop(){this.token=null;}destroy(){this.destroyed=true;}
        }},
        './web_video':require('../src/web_video'),
        './native_movie':class{stop(){}},'./browser_audio_bridge':class{},
        './secure_browser_data':{SecureBrowserData:class{}},
        './frame_delta':require('../src/frame_delta'),'./ipc_protocol':require('../src/ipc_protocol'),
        './wifi_control':noop,'./network_probe':async()=>{probes++;return {};},
    };
    const proc=Object.assign(new EE(),{env:{MGU_BROWSER_APP_UID:'13001',MGU_BROWSER_UID:'3911',
        MGU_BROWSER_ENGINE_ROOT:'/engine',MGU_BROWSER_LISTEN_FD:'4'},getuid:()=>3911,exit:code=>exits.push(code),hrtime:process.hrtime});
    vm.runInNewContext(source,{require:name=>modules[name]||require(name),process:proc,__dirname,console:{log:noop},
        setInterval(fn,delay){const timer={fn,delay};intervals.add(timer);return timer;},clearInterval:t=>intervals.delete(t),
        setTimeout(fn,delay){const timer={fn,delay};timers.add(timer);return timer;},clearTimeout:t=>timers.delete(t)});
    return {browser,remote,exits,get closed(){return closed;},get probes(){return probes;},timers,intervals,
        fire(delay){const t=[...timers].find(t=>t.delay===delay);assert(t);timers.delete(t);return t.fn();},
        connect(uid=13001){
            const socket=Object.assign(new EE(),{_handle:{fd:uid},cork:noop,uncork:noop,write:()=>true,destroy(){this.destroyed=true;this.emit('close');}});
            accept(socket);return socket;
        }};
}
test('An install check or an unrelated UID cannot keep an idle backend awake',async()=>{
    const f=fixture();assert(f.connect(13002).destroyed);assert.equal(f.probes,0);
    await f.fire(30000);assert.deepEqual(f.exits,[0]);assert(f.closed&&f.remote.destroyed);
});
test('A normal launch does not schedule page probes or write per-frame diagnostics',()=>{
    const f=fixture(),socket=f.connect();
    f.browser.emit('started');
    f.browser.emit('performance',{frames:60});
    assert.equal(f.timers.size,0);
    socket.destroy();
});
test('Browser and Chromium share normal CPU and disk priority with other applications',()=>{
    const unit=fs.readFileSync(path.join(__dirname,'../backend/mgu-browser-backend.service'),'utf8');
    for(const setting of ['CPUShares=1024','Nice=0','IOSchedulingClass=best-effort','IOSchedulingPriority=4'])
        assert(unit.split('\n').includes(setting));
    assert(!unit.includes('WantedBy='));
});
test('Heartbeats replace a single deadline, with no periodic network probes or watchdog ticks',async()=>{
    const f=fixture(),socket=f.connect(),channel=clientFor(socket);
    const state=allowed=>channel.json({op:'state',frames:2,allowed,generation:1});
    state(true);const first=[...f.timers][0];state(true);
    assert.equal(f.intervals.size,0);assert(!f.timers.has(first));
    assert.deepEqual([...f.timers].map(t=>t.delay),[1500]);
    assert.equal(f.probes,0);
    channel.json({id:1,op:'network'});await Promise.resolve();assert.equal(f.probes,1);
    state(false);assert.equal(f.timers.size,0);
    state(true);f.browser.child={};f.remote.token='active';
    await f.fire(1500);
    assert(!f.browser.child&&!f.remote.token&&!f.browser.options.gate.check().allowed);
    assert.equal(f.timers.size,0);assert.equal(f.probes,1);
    socket.destroy();
});
function clientFor(socket){
    const wire=new EE();
    const Channel=require('../src/ipc_protocol');
    Object.assign(wire,{cork(){},uncork(){},write(b){socket.emit('data',b);return true;}});
    socket.write=b=>{wire.emit('data',b);return true;};
    return new Channel(wire);
}
test('Minimize suspends center frames, revokes the phone, and permits only existing audio maintenance',async()=>{
    const f=fixture(),socket=f.connect(),channel=clientFor(socket),replies=[];
    channel.on('json',value=>replies.push(value));
    const state=minimized=>channel.json({op:'state',frames:2,allowed:true,generation:1,minimized});
    state(false);f.browser.child={};f.remote.token='active';state(true);
    const {frameReady,frameHeld,keepFrameCurrent}=f.browser.options;
    assert(!frameReady()&&frameHeld()&&!keepFrameCurrent()&&!f.remote.token);
    assert.equal(f.intervals.size,0);assert(f.browser.minimized);
    assert.deepEqual([...f.timers].map(t=>t.delay),[1500]);
    channel.json({id:1,op:'tap'});
    channel.json({id:2,op:'audioRoute',enabled:true});
    channel.json({id:3,op:'clusterVideoFrame'});
    channel.json({id:4,op:'audioStatus'});
    await Promise.resolve();
    assert(!f.browser.tapped&&f.browser.route===undefined);
    assert.deepEqual(replies.filter(r=>r.error).map(r=>r.id),[1,2,3]);
    assert(replies.find(r=>r.id===4).result.connected);
    state(false);assert(f.browser.child&&frameReady()&&f.browser.restore);
    assert.equal(f.intervals.size,0);assert(!f.browser.minimized);assert.equal(f.probes,0);
    socket.destroy();
});
test('A hidden connection cannot start Chromium or replace an existing foreground session',()=>{
    const f=fixture(),socket=f.connect(),channel=new (require('../src/ipc_protocol'))(socket);
    socket.write=b=>{socket.emit('data',b);return true;};
    channel.json({op:'state',allowed:true,generation:1,minimized:true});
    assert(socket.destroyed&&!f.browser.child);
});
test('Explicit exit skips the reopen delay and waits for the last profile save without polling',async()=>{
    const f=fixture(),socket=f.connect(),channel=clientFor(socket);
    channel.json({op:'state',allowed:true,generation:1});
    f.browser.child={};f.remote.token='paired';
    let finish;f.browser.closing=new Promise(resolve=>{finish=resolve;});
    channel.json({id:1,op:'stop',exit:true});socket.destroy();
    assert(!f.browser.child&&!f.remote.token);assert.equal(f.intervals.size,0);
    const exiting=f.fire(0);
    assert.equal(f.timers.size,0);assert(!f.closed);
    finish();await exiting;
    assert.deepEqual(f.exits,[0]);assert(f.closed);
});
test('Disconnect revokes the phone, waits for the profile save and respects a new owner',async()=>{
    const f=fixture(),first=f.connect();assert.equal(f.timers.size,0);
    let finish;f.browser.closing=new Promise(resolve=>{finish=resolve;});f.remote.token='active';
    first.destroy();assert.equal(f.remote.token,null);
    const pending=f.fire(5000);assert(!f.closed);
    const second=f.connect();second.destroy();finish();await pending;
    assert(!f.closed,'a late completion must not cut the next grace period short');
    await f.fire(5000);assert.deepEqual(f.exits,[0]);
});
test('A failed save keeps the recovery profile available until a later successful close',async()=>{
    const f=fixture();f.connect().destroy();f.browser.recoveryProfile='/private/session';
    await f.fire(5000);assert(!f.closed);assert.deepEqual(f.exits,[]);
    f.browser.recoveryProfile=null;f.connect().destroy();await f.fire(5000);assert(f.closed);
});
test('Renderer pressure stops center decode without revoking input or freezing a paired phone',()=>{
    const f=fixture(),socket=f.connect(),channel=new (require('../src/ipc_protocol'))(socket);
    socket.write=b=>{socket.emit('data',b);return true;};
    const state=holdFrames=>channel.json({op:'state',frames:2,allowed:true,generation:1,holdFrames});
    const {frameReady,gate,keepFrameCurrent}=f.browser.options;
    state();assert(frameReady(),'Older apps omit the new field');
    state(true);state(true);assert(!frameReady());assert(gate.check().allowed);assert.equal(f.browser.wakes,0);
    assert(keepFrameCurrent(),'A static final paint behind Settings must reach the browser');
    f.remote.token='paired';assert(frameReady());f.remote.stop();assert(!frameReady());
    state(false);state(false);assert(frameReady());assert(!keepFrameCurrent());assert.equal(f.browser.wakes,1);
    socket.destroy();assert(!frameReady());
});
test('Ordinary minimization keeps media checks only while a route is open or being established',()=>{
    const Browser=require('../src/browser_session');
    const b=new Browser({gate:{check:()=>({allowed:true})}});
    b.child={};b.vehicleAudio={open:false,pending:null};
    try{
        b.syncMediaWatch(false);const first=b.mediaWatch;assert(first);
        b.vehicleAudio.pending={};b.syncMediaWatch(true);assert.equal(b.mediaWatch,first);
        b.vehicleAudio.pending=null;b.vehicleAudio.open=true;b.syncMediaWatch(true);assert.equal(b.mediaWatch,first);
        b.vehicleAudio.open=false;b.syncMediaWatch(true);assert(!b.mediaWatch);
        b.syncMediaWatch(false);assert(b.mediaWatch&&b.mediaWatch!==first);
    }finally{b.child=null;b.syncMediaWatch(false);}
    assert(!b.mediaWatch);
});
