'use strict';

const assert = require('node:assert/strict');
const readline = require('node:readline');
const {setTimeout: delay} = require('node:timers/promises');
const clusterServices = require('../test/fixtures/cluster_services');
const ClusterVideo = require('../src/cluster_video');
const ParkGate = require('../src/park_gate');
const {WIDTH, HEIGHT, ATLAS_BYTES} = require('../src/cluster_video_source');

async function readPin() {
    const interactive = process.stdin.isTTY === true;
    const terminal = readline.createInterface({input:process.stdin, terminal:interactive});
    process.stdout.write('Simulator PIN: ');
    try {
        for await (const line of terminal) {
            if (interactive) process.stdout.write('\n');
            return line;
        }
        return '';
    } finally {
        terminal.close();
        process.stdin.pause();
    }
}

async function waitFor(condition, description) {
    const deadline = Date.now() + 2000;
    while (!condition()) {
        if (Date.now() >= deadline) throw Error('Timed out waiting for ' + description);
        await delay(10);
    }
}

async function exerciseDisplay(services, target) {
    const {socketPath, controlPath, messages, holds} = services;
    const parking = new ParkGate(undefined, {settleMs:0});
    parking.setVisible(true);
    let selected = true;
    let rendererFailed = false;
    let luminance = 48;
    const video = new ClusterVideo({
        socketPath, controlPath,
        allowed: () => selected,
        failed: () => { rendererFailed = true; },
        // The simulator only reads synthetic pixels and uses temporary sockets.
        capture: () => {
            const frame = Buffer.alloc(ATLAS_BYTES, 128);
            frame.fill(luminance++, 0, WIDTH * HEIGHT);
            return frame.toString('base64');
        }
    });
    const timer = setInterval(() => video.update(), 20);
    const start = messages.length;
    try {
        await waitFor(() => video.targets, 'the mock renderer');
        services.host({into:target});
        for (const gear of ['P', 'D', 'N', 'R', 'P']) {
            parking.updateSpeed(gear === 'D' ? 640 : 0);
            const parkAllowed = parking.updateGear(gear).allowed;
            assert.equal(parkAllowed, gear === 'P');
            const before = services.frameCount();
            await waitFor(() => services.frameCount() > before, 'a video frame in simulated ' + gear);
            process.stdout.write(target + ' · ' + gear + ' · video frame received\n');
        }
        assert(messages.slice(start).some(message => message.op === 'layer' && message.target === target));
        assert.equal(rendererFailed, false);
        const released = holds.length;
        selected = false;
        video.update();
        await waitFor(() => holds.slice(released).includes(0), 'the mock navigation source to resume');
        assert(messages.slice(start).some(message => message.op === 'drop'));
        process.stdout.write(target + ' · navigation resumed\n');
    } finally {
        clearInterval(timer);
        video.stop();
    }
}

async function main() {
    if (await readPin() !== '2463') {
        process.stderr.write('Incorrect simulator PIN.\n');
        process.exitCode = 1;
        return;
    }
    const services = await clusterServices();
    try {
        for (const target of ['panel', 'hud']) await exerciseDisplay(services, target);
    } finally {
        await services.close();
    }
}

main().catch(error => {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
});
