const test=require('node:test'),assert=require('node:assert/strict'),{PassThrough}=require('node:stream');
const Channel=require('../src/ipc_protocol');
test('IPC verarbeitet getrennte Header und Nutzdaten und verweigert übergroße Befehle',()=>{
    const socket=new PassThrough();const c=new Channel(socket);let got;c.on('json',v=>got=v);
    const body=Buffer.from('{"op":"state","allowed":false}'),header=Buffer.alloc(8);header.writeUInt32LE(1);header.writeUInt32LE(body.length,4);
    socket.write(header.slice(0,3));socket.write(Buffer.concat([header.slice(3),body]));assert.equal(got.allowed,false);
    const bad=Buffer.alloc(8);bad.writeUInt32LE(1);bad.writeUInt32LE(999999,4);socket.write(bad);assert.equal(socket.destroyed,true);
});
test('IPC erhält große Pixelframes über viele Teile und den nächsten JSON-Befehl ohne zusätzliche Vollkopien',()=>{
    const socket=new PassThrough(),c=new Channel(socket);let frame,message;c.on('frame',b=>frame=b);c.on('json',m=>message=m);
    const pixels=Buffer.alloc(1280*384*4,117),h=Buffer.alloc(8);h.writeUInt32LE(2);h.writeUInt32LE(pixels.length,4);socket.write(h);
    for(let i=0;i<pixels.length;i+=17003)socket.write(pixels.slice(i,i+17003));
    const text=Buffer.from('{"ready":true}'),j=Buffer.alloc(8);j.writeUInt32LE(1);j.writeUInt32LE(text.length,4);socket.write(Buffer.concat([j,text]));
    assert(frame.equals(pixels));assert.equal(message.ready,true);assert.equal(c.body,null);
});

test('Cluster conversion reuses a buffer only after the socket finishes its write',()=>{
    const channel=new Channel(new PassThrough()),writes=[];
    channel.sendParts=(type,parts,done)=>{assert.equal(type,3);writes.push({pixels:parts[1],done});};
    const reply=n=>channel.clusterReply({id:n,binary:true},{atlas:Buffer.alloc(86400,n).toString('base64')});
    reply(1);reply(2);
    assert.notEqual(writes[0].pixels,writes[1].pixels);
    assert.equal(writes[0].pixels[0],1);
    writes[0].done();reply(3);
    assert.equal(writes[0].pixels,writes[2].pixels);
    assert.equal(writes[2].pixels[0],3);
    assert.equal(writes[1].pixels[0],2);
});

test('Cluster replies use a fixed-size binary payload only when the frontend asks',()=>{
    const {ATLAS_BYTES}=require('../src/cluster_video_source');
    const socket=new PassThrough(),channel=new Channel(socket,ATLAS_BYTES);
    const messages=[];
    channel.on('json',message=>messages.push(message));
    const pixels=Buffer.alloc(ATLAS_BYTES,0xe1),atlas=pixels.toString('base64');
    channel.clusterReply({id:23,binary:true},{atlas});
    channel.clusterReply({id:24},{atlas});
    channel.clusterReply({id:25,binary:true},{});
    channel.clusterReply({id:26,binary:true},{atlas:'!'.repeat(atlas.length)});
    channel.json({event:'ready'});
    assert.deepEqual(messages,[
        {id:23,result:{atlas:pixels}},{id:24,result:{atlas}},
        {id:25,result:{}},{id:26,result:{}},{event:'ready'}
    ]);
    channel.send(3,Buffer.alloc(ATLAS_BYTES+3));
    assert(socket.destroyed);
    const backend=new Channel(new PassThrough());
    backend.send(3,Buffer.alloc(ATLAS_BYTES+4));
    assert(backend.socket.destroyed);
});
