'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),EventEmitter=require('node:events');
const {createRelay}=require('../dev/tab-preview');
const {RemoteControl}=require('../src/remote_control');
const {ATLAS_BYTES}=require('../src/cluster_video_source');
const Channel=require('../src/ipc_protocol');

function listen(server){
    return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port)));
}
async function fixture(t){
    let allowed=true;
    const browser=Object.assign(new EventEmitter(),{gate:{check:()=>({allowed})},requireAllowed(){assert(allowed);}});
    const remote=new RemoteControl({browser});
    remote.token='remote-token';
    remote.lastUse=Date.now();
    const server=http.createServer((req,res)=>remote.handle(req,res));
    const url=await listen(server);
    t.after(()=>{remote.destroy();server.close();server.closeAllConnections();});
    return {url,remote,hide(){allowed=false;}};
}
function post(url,key,body,headers={}){
    return fetch(url,{method:'POST',body,headers:{'X-Preview-Key':key,'Content-Type':'application/octet-stream',...headers}}).then(r=>r.status);
}

test('PC preview accepts only a current, frame-only grant and exact size',async t=>{
    const {remote,url,hide}=await fixture(t);
    const frame=Buffer.alloc(ATLAS_BYTES,32),target=url+'/api/preview';
    assert.equal(await post(target,remote.token,frame),403);
    const {key}=remote.startPreview();
    assert.equal((await fetch(url+'/api/state',{headers:{'x-remote-token':key}})).status,401);
    assert.equal(await post(target,remote.token,frame),403);
    assert.equal(await post(target,key,frame,{Origin:'https://example.org'}),403);
    assert.equal(await post(target,key,frame.subarray(1)),400);
    assert.equal(await post(target,key,Buffer.alloc(frame.length+1)),400);
    assert.deepEqual(remote.previewFrame(key),{waiting:true});
    const fresh=remote.startPreview();
    assert.equal(await post(target,key,frame),403);
    remote.preview.until=0;
    assert.equal(await post(target,fresh.key,frame),403);
    const active=remote.startPreview();
    hide();
    assert.equal(await post(target,active.key,frame),403);
    assert.throws(()=>remote.previewFrame(active.key));
});

test('Desktop relay delivers latest picture through binary cluster IPC, no phone control or replay',async t=>{
    assert.throws(()=>createRelay('example.com'));
    assert.throws(()=>createRelay('8.8.8.8'));
    const {remote,url}=await fixture(t);
    const relay=createRelay('127.0.0.1',Number(new URL(url).port));
    const origin=await listen(relay),target=origin+'/frame';
    t.after(()=>{relay.close();relay.closeAllConnections();});
    const {key}=remote.startPreview(),events=[];
    remote.on('remote',e=>events.push(e));
    const frame=Buffer.alloc(ATLAS_BYTES,77);
    const html=await (await fetch(origin)).text();
    assert(html.includes('getDisplayMedia')&&!html.includes(key));
    assert.equal(await post(target,key,frame,{Origin:'http://localhost'}),403);
    assert.equal(await post(target,key,frame,{Origin:origin}),204);
    await new Promise(r=>setTimeout(r,70));
    frame.fill(88);
    assert.equal(await post(target,key,frame,{Origin:origin}),204);
    assert.deepEqual(events,[{event:'preview',key}]);
    const socket=new EventEmitter();
    socket.cork=socket.uncork=()=>{};
    const receiver=new Channel(socket,ATLAS_BYTES),sender=new Channel(socket);
    socket.write=data=>{receiver.receive(data);return true;};
    let result;
    receiver.once('json',message=>{result=message;});
    sender.clusterReply({id:123,binary:true},remote.previewFrame(key));
    assert.deepEqual(result,{id:123,result:{atlas:frame}});
    assert.deepEqual(remote.previewFrame(key),{waiting:true});
    remote.endPreview();
    assert.equal(await post(target,key,frame,{Origin:origin}),502);
});
