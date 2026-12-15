'use strict';
// Beem-Net on iDrive 8: the built app (tools/build_store.py --keep-stage <dir>) through the kit's stubbed head unit
// on a 2880 x 960 renderer that routes touch, with no backend running. Checks that the app starts on the kit that
// knows iDrive 8, where its page is placed (the area under BMW's status bar, over the climate bar: the browser's
// 520 px high page scaled to the height and as wide as the screen), that the whole area is claimed for touch, and that a frame
// is drawn without the backend.
//   node test/id8/layout_smoke.js <dir>
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const keep = path.resolve(process.argv[2] || '');
const stage = path.join(keep, 'dist', 'mgu_browser');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function checkSlowRenderer() {
    const js = path.join(stage, 'source', 'javascript');
    const { RenderClient } = require(path.join(js, 'kit', 'renderd'));
    const { Recorder, setImage } = require(path.join(js, 'kit', 'record'));
    const bridge = require(path.join(js, 'native_image_bridge'));
    const BrowserClient = require(path.join(js, 'browser_client'));
    const EventEmitter = require('events');
    const renderer = new RenderClient();
    const writes = [];
    const socket = {
        bufferSize: 0,
        write(bytes, complete) { this.bufferSize += bytes.length; writes.push({ bytes, complete }); return false; },
    };
    Object.assign(renderer, { sock: socket, connected: true, ready: true, native: true, placement: {} });
    const client = Object.create(BrowserClient.prototype);
    EventEmitter.call(client);
    Object.assign(client, { generation: 1, gate: { check: () => ({ allowed: true }) }, frameInFlight: bridge.frameInFlight });
    client.on('frame', f => {
        setImage(700, f.width, f.height, f.rgba);
        bridge.markDirty(700, f.dirty, f.patch);
    });
    function deliver(y, rows, fill) {
        const header = Buffer.alloc(20);
        [1, 32, 16, y, rows].forEach((value, index) => header.writeUInt32LE(value, index * 4));
        client.frame(Buffer.concat([header, Buffer.alloc(32 * rows * 4, fill)]));
        const frame = new Recorder(32, 16);
        frame.image(700, 0, 0, 32, 16);
        renderer.frame(frame);
    }
    deliver(0, 16, 10);
    const original = client.surface.rgba;
    const firstUpload = writes.find(write => write.complete);
    const initialWrites = writes.length;
    deliver(5, 1, 20);
    assert.equal(firstUpload.bytes[5 * 32 * 4], 10, 'the queued frame retains its original pixels');
    assert.equal(writes.length, initialWrites, 'an already congested renderer gets no additional frame');
    socket.bufferSize = 0;
    firstUpload.complete();
    assert.equal(bridge.frameInFlight(original), false);
    deliver(5, 1, 30);
    const latestUpload = writes.slice(initialWrites).find(write => write.complete);
    assert.equal(latestUpload.bytes.length, 32 * 4, 'the renderer can resume with the dirty band');
    assert.equal(latestUpload.bytes[0], 30, 'the next upload contains the latest pixels');
    latestUpload.complete();
    const rect = (x, y, width, rows, fill) => {
        const header = Buffer.alloc(28);
        [1, 32, 16, 0x80000000 + y, rows, x, width].forEach((value, index) => header.writeUInt32LE(value, index * 4));
        client.frame(Buffer.concat([header, Buffer.alloc(width * rows * 4, fill)]));
        const frame = new Recorder(32, 16);
        frame.image(700, 0, 0, 32, 16);
        return renderer.frame(frame);
    };
    const afterBand = writes.length;
    socket.bufferSize = 0;
    rect(8, 3, 10, 4, 40);
    const rectHeader = writes.slice(afterBand).find(write => write.bytes.length === 32 && write.bytes.readUInt32LE(0) === 0x4d520004);
    assert.deepEqual([16,20,24,28].map(offset => rectHeader.bytes.readUInt32LE(offset)),[8,3,10,4]);
    const patch = writes[writes.indexOf(rectHeader)+1];
    assert.equal(patch.bytes.length,160);
    assert(patch.bytes.every(byte=>byte===40));
    assert.equal(bridge.frameInFlight(client.surface.rgba),false,'Packed patch uploads do not lock the full surface');
    rect(5, 4, 9, 5, 50);
    const afterStall=writes.length;
    socket.bufferSize=0;
    rect(11, 8, 12, 2, 60);
    const recovered = writes.slice(afterStall).find(write => write.bytes.length === 32 && write.bytes.readUInt32LE(0) === 0x4d520004);
    assert.deepEqual([16,20,24,28].map(offset=>recovered.bytes.readUInt32LE(offset)),[5,4,18,6],'A missed upload sends the union of both rectangles');
    const pixels=writes[writes.indexOf(recovered)+1].bytes;
    assert.equal(pixels.length,18*6*4);
    assert.equal(pixels[0],50);
    assert.equal(pixels[(4*18+6)*4],60);
}
function checkMovieRenderer() {
    const js = path.join(stage, 'source', 'javascript');
    const { RenderClient } = require(path.join(js, 'kit', 'renderd'));
    const { Recorder } = require(path.join(js, 'kit', 'record'));
    const bridge = require(path.join(js, 'native_image_bridge'));
    const gpu = new RenderClient('mgu_browser', { info() {} });
    const writes = [];
    gpu._write = bytes => { writes.push(bytes); return true; };
    gpu.connected = true;
    const display = { gpu };
    const handshake = Buffer.alloc(44);
    [0x4d520101,12,1,1,16,101,16,4,1920,720,1].forEach((value, i) => handshake.writeUInt32LE(value, 4*i));
    gpu._data(handshake.subarray(0, 10));
    gpu._data(handshake.subarray(10));
    assert.equal(bridge.movieSupported(display), true);
    gpu.place({ x:0, y:0, w:1920, h:720, scale:1, ox:0, oy:0 });
    const movie = '/dev/shm/mgu-video-beem-fixture';
    const frame = new Recorder(1600, 520);
    bridge.drawMovie(display, frame, movie, 0, 0, 1600, 520);
    gpu.frame(frame);
    gpu.frame(frame);
    const ofType = type => writes.filter(bytes => bytes.readUInt32LE(0) === type);
    assert.equal(ofType(13).length, 1, 'register the file only once at each size');
    assert.equal(ofType(13)[0].subarray(12, 12+movie.length).toString(), movie);
    assert.equal(ofType(7)[0].readUInt32LE(8), 19);
    gpu.place({ x:0, y:0, w:1920, h:640, scale:1, ox:0, oy:0 });
    gpu.frame(frame);
    assert.equal(ofType(13).length, 2, 'register again after a size change');
    bridge.dropMovie(display);
    assert.equal(ofType(14).length, 1);
    const closed = new Recorder(1600, 520).clear(0);
    gpu.frame(closed);
    assert.equal(ofType(13).length, 2, 'a closed movie does not register again');
}
(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beemnet-'));
    process.env.MGU_RENDERD_FILE = path.join(dir, 'stream.bin');
    process.env.MGU_BROWSER_SOCKET = path.join(dir, 'no-backend.sock');
    const errors = [];
    const log = { info() {}, warn() {}, debug() {}, error(m, e) { errors.push(String(m) + ' ' + (e && e.stack || e || '')); } };
    const { headUnit } = require(path.join(keep, 'kit', 'tools', 'hu-stub.js'));
    const hu = headUnit(stage, { dataDir: dir, fresh: true, image: () => Promise.resolve(), log });
    const disp = hu.display;
    const sources = [];
    let visibilityChanged;
    const stoppedSources = new Set();
    hu.ui.onVisible = fn => { visibilityChanged = fn; };
    hu.ctx.signals = {
        watch: async (iface, instance, handlers) => {
            sources.push(handlers);
            return { available: true, shutdown: async () => { stoppedSources.add(handlers); } };
        },
    };
    let browser;
    const Client = require(path.join(stage, 'source', 'javascript', 'browser_client'));
    const connect = Client.prototype.connect;
    Client.prototype.connect = function () { browser = this; return connect.call(this); };
    process.on('unhandledRejection', (e) => errors.push('unhandled: ' + (e && e.stack || e)));
    hu.start();
    await sleep(300);
    for (const id7 of [false, true]) {
        disp.gpu.screen = id7 ? { w: 1920, h: 720 } : { w: 2880, h: 960 };
        disp.gpu.ready = true; disp.gpu.native = true; disp.gpu.touch = true;
        disp._place();
        const pl = disp.place;
        const [r] = JSON.parse(disp.gpu.claimed);
        const claimed = [r.x*pl.scale+pl.ox,r.y*pl.scale+pl.oy,r.w*pl.scale,r.h*pl.scale].map(Math.round);
        assert.deepEqual(claimed,[0,0,pl.w,pl.h],'The whole app surface is claimed before its first redraw');
        if (hu.ui.open) await hu.ui.open('MAIN');
        await hu.loopFn();
        await sleep(100);
        await hu.loopFn();
        const checkIdle = async () => {
            let draws = 0;
            const present = disp.present;
            disp.present = function (...args) { draws++; return present.apply(this,args); };
            try {
                for(let n=0;n<60;n++)await hu.loopFn();
                assert(draws<=2,'idle menu should keep the recorded canvas');
                draws=0;
                disp.lastSent=Date.now()-1100;
                await hu.loopFn();
                assert.equal(draws,1,'the renderer heartbeat still refreshes the menu');
                await hu.loopFn();
                const before=draws;
                const original=disp.focusKey;
                disp.focusKey=original==='tgt:settings'?'tgt:home':'tgt:settings';
                await hu.loopFn();
                assert.equal(draws,before+1,'controller focus redraws the menu immediately');
                disp.focusKey=original;
                await hu.loopFn();
            } finally { disp.present=present; }
        };
        await checkIdle();
        if (!id7) {
            assert.deepStrictEqual([pl.x, pl.y, pl.w, pl.h, pl.full], [0, 76, 2880, 764, true], 'the app area: ' + JSON.stringify(pl));
            assert.strictEqual(pl.oy, 0, 'no strip kept free at the top on iDrive 8');
            assert.ok(Math.abs(pl.scale - 764 / 520) < 0.002, 'scaled to the height: ' + pl.scale);
            assert.ok(pl.ox === 0 && pl.extra === 0 && disp.browserWidth === 1960, 'from edge to edge, 1960 logical px wide, nothing below: ' + JSON.stringify(pl) + ' ' + disp.browserWidth);
        } else {
            assert.deepEqual([pl.x,pl.y,pl.w,pl.h,pl.full],[0,0,1920,720,true]);
            assert.ok(pl.oy===0&&pl.ox===0&&pl.extra===80&&pl.scale===1.2&&disp.browserWidth===1600,'Normal iDrive 7 pages fill the whole display');
            const settings=disp.pageTargets.find(t=>t.key==='settings');
            const x=settings.x+settings.w/2,y=settings.y+settings.h/2;
            assert(y*pl.scale<80,'Settings is now in the area previously reserved for the status strip');
            disp.gpu.emit('touch',1,x,y);disp.gpu.emit('touch',3,x,y);
            await new Promise(resolve=>setImmediate(resolve));
            await hu.loopFn();
            assert(disp.pageTargets.some(t=>t.key==='streaming-settings'),'Tapping the full-screen toolbar opens Settings');
            await checkIdle();
            const picture=disp.pageTargets.find(t=>t.key==='picture');
            await picture.run();
            await hu.loopFn();
            const changed=disp.pageTargets.find(t=>t.key==='picture');
            assert.notStrictEqual(changed,picture,'changing a setting rebuilds the menu');
            await changed.run();
            await hu.loopFn();
            await disp.pageTargets.find(t=>t.key==='settings-done').run();
            await hu.loopFn();
        }
        console.log('ok   ' + (id7 ? 'iDrive 7' : 'iDrive 8') + ' placement ' + JSON.stringify({ x: pl.x, y: pl.y, w: pl.w, h: pl.h, scale: pl.scale, ox: pl.ox, oy: pl.oy, extra: pl.extra }));
    }
    assert.deepStrictEqual(errors, [], 'no error logged');
    checkSlowRenderer();
    checkMovieRenderer();
    console.log('ok   a slow renderer retains queued pixels and resumes with the latest update');
    assert(browser);
    browser.emit('navigation', 'https://example.org/');
    browser.emit('frame', { width: 32, height: 16, rgba: Buffer.alloc(32 * 16 * 4, 200) });
    const displayedPicture = () => disp.last.frame.images.has(700);
    await hu.loopFn();
    assert.equal(displayedPicture(), false, 'vehicle with unknown Park state sees no browser pixels');
    const [speed, gear] = sources;
    const stopped = () => speed.statusCarSpeed2({ speedVehicleCentreOfGravity: 0 });
    const confirmPark = async (quietSpeed = false) => {
        stopped();
        gear.DataPowerTrain2({ statusGearSelectionDrive: 3 });
        await sleep(1500);
        if (!quietSpeed) stopped();
        await sleep(1550);
        await hu.loopFn();
    };
    const leavePark = async () => {
        gear.DataPowerTrain2({ statusGearSelectionDrive: 5 });
        speed.statusCarSpeed2({ speedVehicleCentreOfGravity: 640 });
        await hu.loopFn();
    };
    const target = key => disp.pageTargets.find(item => item.key === key);
    const press = async key => {
        assert(target(key), 'missing control ' + key);
        await target(key).run();
        await hu.loopFn();
    };
    const unlock = async () => {
        for(const digit of '2463')await press('admin-digit-'+digit);
        await press('admin-unlock');
    };
    await press('settings');await press('admin-settings');await unlock();
    assert(target('admin-lock')&&!target('admin-cluster')&&!target('admin-passenger'));
    // Both providers online, but this vehicle hasn't sent a selector event.
    for(let i=0;i<6;i++){stopped();if(i<5)await sleep(1020);}
    await hu.loopFn();
    assert(!target('admin-source'),'PIN and zero speed alone cannot select a cluster source');
    await press('admin-lock');await press('admin-back');
    const beforeTestRequest=browser.request;
    browser.request=function(op){
        return op==='mediaCapabilities'?Promise.resolve({mediaEnabled:true}):beforeTestRequest.apply(this,arguments);
    };
    await press('streaming-settings');await press('cluster-video-toggle');
    assert(!target('source-follow'));
    await press('test-cluster');await press('admin-digit-2');await press('admin-back');
    assert(target('source-maps')&&!target('source-follow'),'Cancelling the PIN returns without starting the test');
    stopped();await press('test-cluster');
    for(const digit of '1111')await press('admin-digit-'+digit);
    await press('admin-unlock');assert(target('admin-digit-1')&&!target('source-follow'));
    await unlock();
    assert(target('source-follow')&&disp.focusKey==='tgt:test-cluster','Unlock returns to the requested cluster test');
    await press('test-cluster');assert(!target('source-follow'),'End test immediately removes video sources');
    await press('source-back');await press('streaming-back');await press('admin-settings');
    await press('admin-lock');await press('admin-back');
    stopped();await press('streaming-settings');await press('passenger-video-settings');
    await press('test-passenger');await unlock();
    assert(target('test-passenger')&&!target('passenger-video-ack'),'The test never grants the persistent passenger setting');
    await press('passenger-video-back');await press('streaming-back');await press('settings-done');
    assert(displayedPicture(),'The requested passenger test resumed');
    stopped();await press('settings');await press('admin-settings');
    assert(!target('admin-source'),'Passenger test did not enable cluster output');
    await press('admin-passenger');
    browser.request=beforeTestRequest;
    console.log('ok   local PIN resumes only the requested test and respects cancellation');
    await press('admin-cluster');await press('admin-source');
    await press('source-follow');await press('admin-passenger');
    await press('admin-back');await press('settings-done');
    assert(displayedPicture(),'separately authorized stationary passenger test displays the page');
    // A shift is sufficient, without waiting for the first nonzero speed.
    gear.DataPowerTrain2({statusGearSelectionDrive:5});
    await hu.loopFn();assert(!displayedPicture(),'Drive cancels both tests');
    await press('settings');await press('admin-settings');
    assert(target('admin-digit-1')&&!target('admin-lock'),'test session relocks on Drive');
    await press('admin-back');await press('settings-done');
    console.log('ok   separate stationary tests work without a Park event and stop on a shift out of Park');
    await confirmPark(true);
    assert.equal(displayedPicture(), true, 'the center picture shows when Park is confirmed and speed stays quiet at zero');
    const resize = browser.resize, raster = [];
    browser.child = true;
    browser.resize = async (...dimensions) => { raster.push(dimensions); };
    const draw=async()=>{await hu.loopFn();await new Promise(resolve=>setImmediate(resolve));};
    await draw();
    assert.equal(raster.at(-1)[0], 960, 'Fast mode keeps the usual size when browsing');
    const browsingSize=raster.at(-1).slice(0,3);
    assert.equal(browsingSize[2],100,'Tablet mode starts at native zoom without a private settings target');
    const originalTime=Date.now,initialSent=disp.lastSent,wasWaiting=disp.gpu.waiting;
    try {
        let clock=Date.now();
        Date.now=()=>clock;
        for(let i=0;i<3;i++){
            disp.gpu.waiting=true;disp.lastSent=clock-150;
            await draw();clock+=250;
        }
        assert.deepEqual(raster.at(-1),[...browsingSize,768],'Slow page delivery reduces capture without relayout');
        browser.emit('navigation','https://example.org/next');
    } finally {Date.now=originalTime;disp.lastSent=initialSent;disp.gpu.waiting=wasWaiting;}
    await draw();assert.equal(raster.at(-1)[3],1280,'The next page starts with normal quality');
    browser.emit('media', { fullscreen: false, hasMedia: true, playerMode: true, playing: true });
    await draw();
    assert.deepEqual(raster.at(-1),[...browsingSize,768],'Fast mode reduces capture size without resizing an inline player');
    const inlineChanges=raster.length;
    for(let n=0;n<4;n++){
        browser.emit('media',{fullscreen:false,hasMedia:true,playerMode:n%2===0,playing:n%2===0});
        browser.emit('location','https://example.org/?preview='+n);
        await draw();
    }
    assert.equal(raster.length,inlineChanges,'SPA preview changes must not repeatedly resize or reconfigure capture');
    browser.emit('media', { fullscreen: false });
    await hu.loopFn();
    // Count actual compositions, independent of CPU speed. A fresh picture
    // must invalidate the idle path even if its shape stays the same.
    const present=disp.present;
    let redraws=0;
    disp.present=function(...args){redraws++;return present.apply(this,args);};
    await hu.loopFn();
    redraws=0;
    for(let n=0;n<60;n++)await hu.loopFn();
    assert(redraws<3,'Idle browser frames should not rebuild the toolbar '+redraws+' times');
    browser.emit('frame',{width:32,height:16,rgba:Buffer.alloc(32*16*4,170)});
    const before=redraws;
    await hu.loopFn();
    assert.equal(redraws,before+1,'New pixels bypass the idle cache');
    disp.present=present;
    const canvas=hu.ctx.canvas,originalSocket=disp.gpu.sock,originalWaiting=disp.gpu.waiting;
    let recordings=0;
    hu.ctx.canvas=(...args)=>{recordings++;return canvas(...args);};
    const nextImage=value=>browser.emit('frame',{width:32,height:16,rgba:Buffer.alloc(32*16*4,value)});
    try{
        for(let i=0;i<20;i++){nextImage(i);await draw();}
        assert(recordings<3,'Picture-only updates reuse the toolbar and tap targets');
        const version=disp.gpu.sent.image.get(700);
        nextImage(42);await draw();
        assert.equal(disp.gpu.sent.image.get(700),version+1,'Fresh pixels must still be uploaded');
        browser.emit('tabs',[{id:'page',active:true,url:'https://example.org/'}]);await draw();
        assert(target('tab-page'),'A tab change replaces cached touch targets');
        await press('settings');assert(browser.holdFrames,'Covered web content pauses center frames');
        await press('settings-done');assert(!browser.holdFrames);
        disp.gpu.sock={bufferSize:512};nextImage(43);await draw();
        assert(browser.holdFrames,'A full native socket pauses upstream decode');
        disp.gpu.sock=originalSocket;disp.gpu.waiting=false;await draw();
        assert(!browser.holdFrames,'A renderer tick releases the pending browser picture');
    }finally{
        disp.gpu.sock=originalSocket;disp.gpu.waiting=originalWaiting;hu.ctx.canvas=canvas;
    }
    browser.emit('tabs',[]);
    browser.emit('navigation','https://example.org/next');
    await draw();
    // No touch or toolbar selection precedes the first knob turn.
    const moves=[],restore={};
    for(const key of ['scroll','selectVisible','focusPage','pressPage','leavePage','focusMedia','pressMedia']){
        restore[key]=browser[key];
        browser[key]=async delta=>{moves.push([key,delta]);};
    }
    const raw=sources.find(s=>s.statusRotaryEncoderState).statusRotaryEncoderState;
    const signal=k=>raw({frontRotaryEncoderOperation:k,frontRotaryEncoderPushButton:'DREHGEBER_NICHT_GEDRUECKT',frontRotaryEncoderDeflection:'NICHT_GEDRUECKT'});
    signal(65535);signal(0);
    const packet=(k,pb=0,df=0)=>{
        const p=Buffer.alloc(13);
        p.writeUInt32LE(0x4d520103);p.writeUInt32LE(5,4);
        p.writeUInt16BE(k,9);p[11]=pb;p[12]=df;
        disp.gpu._data(p);
    };
    packet(0);packet(65535);signal(1);
    packet(65535,1);packet(65535,2);packet(65535);
    packet(1);packet(1,1);packet(1);
    await sleep(10);
    assert.deepEqual(moves,[['scroll',72],['scroll',-72],['selectVisible',undefined],['focusPage',2],['pressPage',undefined]]);
    packet(1,0,4);packet(1);packet(2);
    await sleep(10);assert.deepEqual(moves.slice(-2),[['leavePage',undefined],['scroll',72]]);
    packet(2,0,10);packet(2);packet(3);
    await sleep(10);assert(disp.focusKey&&disp.focusKey.startsWith('tgt:'),'Left tilt returns to browser controls');
    const count=moves.length;
    packet(4);await sleep(10);assert.equal(moves.length,count,'Toolbar detents stay out of the page');
    packet(4,0,7);packet(4);packet(5);await sleep(10);
    assert.deepEqual(moves.at(-1),['scroll',72],'Down tilt reenters the page');
    browser.emit('media',{fullscreen:true,playerMode:true,hasSiteControls:true});
    packet(6);packet(6,1);packet(6);await sleep(10);
    assert.deepEqual(moves.slice(-2),[['focusMedia',1],['pressMedia',undefined]]);
    Object.assign(browser,restore);
    console.log('ok   BMW FrontCCU and renderer packets scroll, select, press, tilt and operate fullscreen media');

    const placed=disp.place,claimed=disp.gpu.claimed;
    browser.emit('media', { fullscreen: true, hasMedia: false, playerMode: false });
    await draw();
    assert.equal(raster.at(-1)[0], 960, 'Fullscreen documents keep their web raster');
    browser.emit('media', { fullscreen: true, hasMedia: true, playerMode: true });
    await draw();
    const [videoWidth, , videoZoom, videoCapture] = raster.at(-1);
    assert.equal(videoCapture, 768, 'Fast mode uses a smaller fullscreen capture');
    assert.equal(videoWidth * 100 / videoZoom, 960, 'Fullscreen video keeps the tablet CSS width');
    const originalRequest=browser.request,hasMovies=disp.gpu.movieCap;
    let offered;
    browser.request=async(op,args)=>{if(op==='webVideo')offered=args.token;return {};};
    disp.gpu.movieCap=true;
    browser.emit('ready',{videoLayer:true});
    const webMovie={fullscreen:true,hasMedia:true,playerMode:true,playing:true,videoLayer:true,hasSiteControls:true};
    browser.emit('media',webMovie);
    for(let i=0;i<5&&!offered;i++)await draw();
    assert(offered,'eligible fullscreen player requests a shared surface');
    assert(!disp.gpu.moviePath,'normal image remains visible until a frame arrives');
    browser.emit('videoLayer',{token:offered,ready:true});
    await draw();
    const surface=disp.gpu.moviePath;
    assert(surface&&surface.endsWith(offered)&&fs.existsSync(surface),'native video layer selected');
    browser.emit('media',Object.assign({},webMovie,{videoLayer:false}));
    await draw();
    assert(!disp.gpu.moviePath&&!fs.existsSync(surface),'return to normal page releases the video surface');
    browser.request=originalRequest;disp.gpu.movieCap=hasMovies;
    const tap = browser.tap, taps = [];
    browser.tap = async (...point) => { taps.push(point); };
    disp.gpu.emit('touch',1,1,32);
    disp.gpu.emit('touch',3,1,32);
    await sleep(10);
    assert.equal(taps.length,1,'A tap at the iDrive 7 left edge reaches the page');
    assert(taps[0][0]>0&&taps[0][0]<2,'Left-edge touch keeps its position in the browser');
    assert(hu.ui.isVisible('MAIN'),'Left-edge input leaves Beem-Net open');
    browser.tap = tap;

    const realNow = Date.now, sent = disp.lastSent, waiting = disp.gpu.waiting;
    let now = realNow();
    try {
        Date.now = () => now;
        for(let tick=0;tick<3;tick++){
            disp.gpu.waiting=true;disp.lastSent=now-150;
            await draw();
            assert.equal(raster.at(-1)[3],tick<2?768:640,'Fast mode reduces capture after sustained renderer pressure');
            now+=250;
        }
        disp.gpu.waiting=false;
        await draw();
        assert.equal(raster.at(-1)[3],640,'Fast mode holds the reduced capture size when the renderer catches up');
        assert.equal(raster.at(-1)[0]*100/raster.at(-1)[2],960,'Reduced raster keeps the fullscreen CSS width');
    } finally {
        Date.now=realNow;disp.lastSent=sent;disp.gpu.waiting=waiting;
    }
    browser.emit('media', { fullscreen: false });
    await draw();
    assert.equal(raster.at(-1)[0], 960, 'Leaving fullscreen restores the web raster');
    assert.equal(disp.place,placed,'Site fullscreen toggles the toolbar without moving the app surface');
    assert.equal(disp.gpu.claimed,claimed,'Leaving site fullscreen keeps the full touch area');
    browser.child = false;
    browser.resize = resize;
    await leavePark();
    assert.equal(displayedPicture(), false, 'the picture is blank on the first draw outside Park');
    const request = browser.request;
    browser.request = function (op) {
        return op === 'mediaCapabilities' ? Promise.resolve({ mediaEnabled: true }) : request.apply(this, arguments);
    };
    const passengerSettings = async () => {
        await press('settings');
        await press('streaming-settings');
        await press('passenger-video-settings');
    };
    const closePassengerSettings = async () => {
        await press('passenger-video-back');
        await press('streaming-back');
        await press('settings-done');
    };
    await press('settings');
    await press('streaming-settings');
    await press('cluster-video-toggle');
    assert(target('source-maps'),'navigation can be selected outside Park');
    assert(!target('test-cluster'),'Drive prevents starting the cluster test');
    assert.equal(target('source-follow'),undefined);
    assert.equal(target('source-host'),undefined);
    assert.equal(target('source-slot'),undefined);
    await confirmPark();
    assert(target('source-follow')&&target('source-host')&&target('source-slot'),'parked preview can use the Maps layout or either manual placement');
    await press('source-follow');
    await press('cluster-video-toggle');
    await press('source-maps');
    await press('streaming-back');
    await press('settings-done');
    await leavePark();
    await passengerSettings();
    assert(!target('test-passenger'),'Drive prevents starting the passenger test');
    assert.equal(target('passenger-video-ack'), undefined, 'the acknowledgement can only be enabled in Park');
    await confirmPark(true);
    await press('passenger-video-ack');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'browser-state.json'),'utf8')).passengerVideo,true);
    await closePassengerSettings();
    await leavePark();
    assert.equal(displayedPicture(), true, 'the acknowledged passenger picture continues outside Park');
    await passengerSettings();
    await press('passenger-video-ack');
    await closePassengerSettings();
    assert.equal(displayedPicture(), false, 'revoking acknowledgement hides the picture outside Park');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'browser-state.json'),'utf8')).passengerVideo,false);
    assert.deepStrictEqual(errors, [], 'Park transitions logged no errors');
    await press('settings');await press('admin-settings');await unlock();
    assert(target('admin-lock')&&!target('admin-cluster')&&!target('admin-passenger'));
    const shown = hu.ui.isVisible;
    hu.ui.isVisible = () => false;
    visibilityChanged('MAIN',false);
    await sleep(30);
    assert(!browser.active && !browser.socket && !browser.timer && !browser.retry && !browser.surface);
    assert(stoppedSources.has(speed) && stoppedSources.has(gear));
    assert([...stoppedSources].some(handlers => handlers.statusRotaryEncoderState));
    const watchCount = sources.length;
    hu.ui.isVisible = shown;
    visibilityChanged('MAIN',true);
    await draw();
    assert(browser.active && browser.timer && sources.length >= watchCount + 3);
    assert(target('admin-digit-1')&&!target('admin-lock'),'hiding the app expires admin access');
    assert(!displayedPicture(), 'Reopening cannot reuse an old picture or Park state');
    assert.deepStrictEqual(errors, [], 'Hide and reopen logged no errors');
    console.log('ok   hidden browser releases controller and vehicle watches, picture and IPC, then wakes on reopen');
    // An established cluster layer retains only its parked playback lease.
    await press('admin-back');await press('settings-done');
    const live=sources.slice(watchCount);
    const speedNow=live.find(s=>s.statusCarSpeed2),gearNow=live.find(s=>s.DataPowerTrain2);
    const zero=()=>speedNow.statusCarSpeed2({speedVehicleCentreOfGravity:0});
    gearNow.DataPowerTrain2({statusGearSelectionDrive:3});
    for(let i=0;i<3;i++){zero();await sleep(1020);}
    zero();
    const Cluster=require(path.join(stage,'source','javascript','cluster_video'));
    let feed;
    Cluster.prototype.connect=function(){feed=this;};
    const normalRequest=browser.request;
    let revoked=false;
    browser.request=async function(op){
        if(op==='remoteStatus')return {active:true,url:'http://192.168.1.2:39123/r/test',address:'192.168.1.2'};
        if(op==='remotePreviewStart')return {key:'12345678901234567890'};
        if(op==='remotePreviewStop'){revoked=true;return {};}
        return normalRequest.apply(this,arguments);
    };
    await press('settings');await press('remote-settings');await press('remote-preview');
    browser.emit('remote',{event:'preview',key:'12345678901234567890'});
    assert(feed&&feed.options.allowed());
    gearNow.DataPowerTrain2({statusGearSelectionDrive:5});
    assert(!feed.options.allowed(),'An external tab loses permission immediately on shift');
    await sleep(160);await draw();
    assert(revoked&&!target('remote-preview'),'Drive revokes the code and blocks another preview');
    await press('remote-back');await press('settings-done');
    browser.request=normalRequest;
    console.log('ok   desktop tab stops on Drive and cannot resume with the old code');
    // Keep an old Unlock callback to model a tap in flight across a gear change.
    gearNow.DataPowerTrain2({statusGearSelectionDrive:3});
    for(let i=0;i<5;i++){zero();await sleep(1020);}
    zero();await passengerSettings();await press('test-passenger');
    for(const digit of '2463')await press('admin-digit-'+digit);
    const staleUnlock=target('admin-unlock');
    gearNow.DataPowerTrain2({statusGearSelectionDrive:5});
    await staleUnlock.run();await draw();
    assert(target('passenger-video-back')&&!target('test-passenger')&&!target('admin-lock'));
    await press('passenger-video-back');await press('streaming-back');await press('admin-settings');
    assert(target('admin-digit-1')&&!target('admin-unlock'),'A queued PIN submission cannot outlive the request');
    await press('admin-back');await press('settings-done');
    gearNow.DataPowerTrain2({statusGearSelectionDrive:3});
    for(let i=0;i<3;i++){zero();await sleep(1020);}
    zero();feed=null;
    const watchURL='https://www.youtube.com/watch?v=parked';
    browser.emit('tabs',[{id:'watch',url:watchURL,title:'Video',active:true}]);
    browser.emit('navigation',watchURL);
    browser.emit('frame',{width:32,height:16,rgba:Buffer.alloc(32*16*4)});
    browser.emit('media',{hasMedia:true,playerMode:true,fullscreen:true,playing:true,paused:false});
    browser.clusterVideoFrame=async()=>Buffer.alloc(86400);
    await draw();await press('quick-cluster');
    assert(feed);await press('cluster-size-50');assert.equal(feed.size,50);
    await press('cluster-size-100');assert.equal(feed.size,100);
    await feed.options.capture();feed.layer=true;
    browser.emit('media',{hasMedia:true,playerMode:true,fullscreen:false,playing:true,paused:false});
    assert(feed.options.allowed(),'Exiting fullscreen retains the pinned video');
    hu.ui.isVisible=()=>false;visibilityChanged('MAIN',false);
    await sleep(150);
    assert(browser.active&&browser.clusterOnly==='watch'&&feed.options.allowed());
    assert(!browser.gate.check().allowed,'Background play never grants center input');
    assert(!stoppedSources.has(speedNow)&&!stoppedSources.has(gearNow));
    gearNow.DataPowerTrain2({statusGearSelectionDrive:5});
    assert(!feed.options.allowed(),'A shift out of Park immediately stops background capture');
    await sleep(180);
    assert(!browser.active&&!browser.clusterOnly&&stoppedSources.has(speedNow)&&stoppedSources.has(gearNow));
    assert.deepStrictEqual(errors, [], 'Background shutdown logged no errors');
    console.log('ok   parked cluster survives center hide and disconnects on Drive');
    Client.prototype.connect = connect;
    browser.destroy();
    console.log('ok   iDrive 7 defaults to Park-only and remembers or revokes passenger acknowledgement');
    console.log('ok   the app starts and draws without its backend, nothing logged as an error');
    process.exit(0);
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
