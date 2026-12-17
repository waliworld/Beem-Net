'use strict';

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

function packet(value) {
    const body = Buffer.from(JSON.stringify(value));
    const header = Buffer.alloc(5);
    header.writeUInt32LE(body.length + 1);
    header[4] = 0x4a;
    return Buffer.concat([header, body]);
}

function listen(server, socketPath) {
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(socketPath, () => {
            server.removeListener('error', reject);
            resolve();
        });
    });
}

async function clusterServices(onFrame,initialMapStatus,rendererHello) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'beem-cluster-'));
    const socketPath = path.join(directory, 'render.sock');
    const controlPath = path.join(directory, 'ctl.sock');
    const messages = [];
    const holds = [];
    const peers = new Set();
    let rendererPeer, controlPeer, busyUntil=0, attempts=0;
    let acknowledge = true;
    let mapStatus=Object.assign({ev:'status',map_held:0},initialMapStatus);
    function sendMapStatus(peer,held) {
        const snapshot=Object.assign({},mapStatus,{map_held:held});
        if(held)delete snapshot.map_window;
        peer.write(JSON.stringify(snapshot)+'\n');
    }

    function remember(peer) {
        peers.add(peer);
        peer.on('error', () => {});
        peer.once('close', () => peers.delete(peer));
    }

    const control = net.createServer(peer => {
        remember(peer);
        attempts++;
        if(Date.now()<busyUntil){
            peer.end(JSON.stringify({ev:'status',state:'error',reason:'busy'})+'\n');
            return;
        }
        controlPeer = peer;
        let held=0;
        sendMapStatus(peer,held);
        let input = '';
        peer.setEncoding('utf8');
        peer.on('data', chunk => {
            input += chunk;
            let end;
            while ((end = input.indexOf('\n')) >= 0) {
                const command = JSON.parse(input.slice(0, end));
                input = input.slice(end + 1);
                if (command.cmd !== 'hold-map') throw Error('Unexpected map control command');
                holds.push(command.on);
                if (command.on && acknowledge) {
                    held=1;
                    sendMapStatus(peer,held);
                }
            }
        });
    });

    const renderer = net.createServer(peer => {
        remember(peer);
        rendererPeer = peer;
        let input = Buffer.alloc(0);
        peer.on('data', data => {
            input = Buffer.concat([input, data]);
            while (input.length >= 5) {
                const end = 4 + input.readUInt32LE(0);
                if (input.length < end) return;
                const type = input[4];
                const body = input.subarray(5, end);
                input = input.subarray(end);
                if (type === 0x4a) {
                    const message = JSON.parse(body);
                    messages.push(message);
                    if (message.op === 'status') peer.write(packet({ev:'status', text:'ok'}));
                    if (message.op === 'hello') {
                        const hello = packet(rendererHello || {ev:'hello', backend:'id7', targets:'map:1088x480,panel:1920x720,hud:800x480'});
                        peer.write(hello.subarray(0, 4));
                        peer.write(hello.subarray(4));
                    }
                } else {
                    if (onFrame) onFrame(body.subarray(14));
                    messages.push({type, ref:body.readUInt32LE(0), rects:body.readUInt16LE(12), bytes:body.length - 14});
                }
            }
        });
    });

    function close() {
        for (const peer of peers) peer.destroy();
        return Promise.all([control, renderer].map(server => new Promise(resolve => server.close(resolve))))
            .then(() => fs.rmSync(directory, {recursive:true, force:true}));
    }

    try {
        await listen(control, controlPath);
        await listen(renderer, socketPath);
    } catch (error) {
        await close();
        throw error;
    }

    return {
        socketPath, controlPath, messages, holds, close,
        get rendererPeer() { return rendererPeer; },
        get controlPeer() { return controlPeer; },
        get attempts() { return attempts; },
        busyFor(ms) { busyUntil=Date.now()+ms; },
        setAck(enabled) { acknowledge = enabled; },
        acknowledgeHold() {
            acknowledge = true;
            sendMapStatus(controlPeer,1);
        },
        mapStatus(changes,held=0) {
            mapStatus=Object.assign({},mapStatus,changes);
            sendMapStatus(controlPeer,held);
        },
        cap(fps) { rendererPeer.write(packet({ev:'fps_cap', fps})); },
        rendererEvent(value) { rendererPeer.write(packet(value)); },
        host(changes) {
            rendererPeer.write(packet(Object.assign({
                ev:'host', target:'map', into:'panel', shown:1, x:100, y:80, w:640, h:400
            }, changes)));
        },
        frameCount() { return messages.filter(message => message.type === 0x46).length; }
    };
}

module.exports = clusterServices;
