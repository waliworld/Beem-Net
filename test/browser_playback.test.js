'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const probe=require('../src/browser_playback');
const ranges=pairs=>({length:pairs.length,start:i=>pairs[i][0],end:i=>pairs[i][1]});
function player(changes={}){
    class Video{}
    const video=Object.assign(new Video(),{currentTime:12,currentSrc:'blob:sample',readyState:2,
        duration:600,buffered:ranges([[0,12],[12.18,30]]),seekable:ranges([[0,600]]),playbackRate:1},changes);
    const document={querySelector:()=>null};
    let now=0;
    const inspect=vm.runInNewContext('('+probe.toString()+')',{HTMLVideoElement:Video,
        performance:{now:()=>now},document,getComputedStyle:()=>({visibility:'visible'})});
    return {document,video,tick:(ms=1000)=>{now+=ms;return inspect(video,true,true);}};
}
test('A single small gap advances into buffered data only after four seconds of stalled playback',()=>{
    const {tick,video}=player();
    for(let i=0;i<4;i++)assert.equal(tick(),'');
    assert.equal(video.currentTime,12);
    assert.equal(tick(),'');assert.equal(video.currentTime,12.19);
    video.buffered=ranges([[0,12.19],[12.26,30]]);
    for(let i=0;i<14;i++)tick();
    assert.equal(video.currentTime,12.19,'Repeated seeks are rate limited');
    assert.equal(tick(),'stalled');
    video.currentTime=13;assert.equal(tick(),'');
});
test('Pause, ordinary buffering, protected playback and non-seekable gaps never trigger automatic seeks',()=>{
    for(const changes of [{paused:true},{seeking:true},{ended:true},{mediaKeys:{}},{srcObject:{}},
        {duration:Infinity},{playbackRate:0},{readyState:4},{seekable:ranges([])},
        {buffered:ranges([[0,12],[14,30]])},{buffered:ranges([[0,12]])}]){
        const {video,tick}=player(changes);
        for(let i=0;i<15;i++)tick();
        assert.equal(video.currentTime,12);
    }
    const {tick}=player();
    tick();assert.equal(tick(20000),'','A sampling gap is not a stall');
});
test('Only visible YouTube errors and real network or decoder failures offer a retry',()=>{
    const {tick,document,video}=player({paused:true});
    document.querySelector=()=>({getClientRects:()=>[]});assert.equal(tick(),'');
    video.error={code:2};assert.equal(tick(),'network');
    video.error.code=3;assert.equal(tick(),'decode');
    video.error.code=1;assert.equal(tick(),'');
    document.querySelector=()=>({getClientRects:()=>[{}]});assert.equal(tick(),'player');
    document.hidden=true;assert.equal(tick(),'');
});
