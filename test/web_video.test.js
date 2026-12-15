'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const WebVideo=require('../src/web_video');
const {createSurface}=require('../src/movie_surface');
const {markControl}=require('../src/browser_input_focus');
const probe=require('../src/browser_playback');

test('Video layer commits complete I420 slots and returns to the browser on size change',()=>{
    const surface=createSurface(),events=[],buffers=new Set();
    const layer=new WebVideo(process.getuid(),e=>events.push(e),{
        decode(width,data){buffers.add(data);data.fill(width,0,64*48*3/2);return width<<16|48;}
    });
    try{
        layer.open(surface.token);
        assert.equal(events.length,0);
        for(let i=1;i<=6;i++){
            assert(layer.write(64));
            const file=fs.readFileSync(surface.path);
            assert.deepEqual(Array.from({length:10},(_,j)=>file.readUInt32LE(j*4)),[0x4656474d,1,64,48,i,i%3,3,0,1,0]);
            assert.equal(file[64+(i%3)*64*48*3/2],64);
        }
        assert.equal(buffers.size,1);
        assert.deepEqual(events,[{token:surface.token,ready:true}]);
        assert.equal(layer.write(48),false);
        assert.equal(events[1].ready,false);
        assert.equal(layer.active,null);
        assert.throws(()=>layer.open(surface.token),/Invalid movie surface/);
        assert.throws(()=>layer.open('../elsewhere'),/Invalid movie surface/);
    }finally{layer.close();surface.remove();}
});

test('Only a deliberate YouTube focus prepares a watch page, respecting data saver and playing media',()=>{
    const origin='https://www.youtube.com',hints=[];
    let task,playing=false;
    const element={tagName:'A',href:origin+'/watch?v=123456789ab&list=private',style:{
        getPropertyValue(){return '';},getPropertyPriority(){return '';},setProperty(){}},addEventListener(){}};
    const document={activeElement:element,head:{appendChild:h=>hints.push(h.href)},createElement:()=>({}),
        querySelectorAll:()=>playing?[{}]:[]};
    const connection={saveData:true};
    const mark=vm.runInNewContext('('+markControl.toString()+')',{location:{origin},document,URL,navigator:{connection},
        setTimeout(fn,delay){assert.equal(delay,1000);task=fn;},clearTimeout(){}});
    mark(element);task();connection.saveData=false;
    playing=true;mark(element);task();playing=false;
    mark(element);document.activeElement=null;task();
    assert.equal(hints.length,0);
    document.activeElement=element;mark(element);task();mark(element);task();
    assert.deepEqual(hints,[origin+'/watch?v=123456789ab']);
});

test('A direct MP4 can restore its playhead once after a network error without touching DRM or live media',()=>{
    class Video{}
    for(const scenario of [{},{mediaKeys:{}},{duration:Infinity},{currentSrc:'blob:mse'},{paused:true}]){
        const url='https://example.org/clip.mp4';
        const events={};let loads=0,plays=0;
        const v=Object.assign(new Video(),{src:url,currentSrc:url,isConnected:true,currentTime:15,duration:240,playbackRate:1,
            load(){loads++;},play(){plays++;return Promise.resolve();},
            addEventListener(k,fn){events[k]=fn;},removeEventListener(k){delete events[k];}},scenario);
        const check=vm.runInNewContext('('+probe.toString()+')',{document:{},navigator:{},HTMLVideoElement:Video,
            performance:{now:()=>3000},setTimeout,clearTimeout});
        check(v,true,false);
        v.error={code:2};v.currentTime=0;
        check(v,true,false);
        if(Object.keys(scenario).length){assert.equal(loads,0);continue;}
        assert.equal(loads,1);events.loadedmetadata();
        assert.equal(v.currentTime,15);assert.equal(plays,1);
        assert.equal(check(v,true,false),'network');assert.equal(loads,1);
    }
});

test('A repeated fullscreen JPEG keeps the published slot and skips redundant conversions',()=>{
    const surface=createSurface();let reads=0;
    const layer=new WebVideo(process.getuid(),()=>{},{decode(jpeg,out){reads++;out.fill(42);return 64<<16|48;}});
    try{
        layer.open(surface.token);
        for(const id of [1,1,1,2,2])assert(layer.write(Buffer.from([id])));
        assert.equal(reads,2);
        assert.equal(fs.readFileSync(surface.path).readUInt32LE(16),2);
    }finally{layer.close();surface.remove();}
});
