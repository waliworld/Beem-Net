'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Input=require('../src/browser_input'),Controller=require('../src/browser_controller');
const Browser=require('../src/browser_session');
test('iDrive ignores unavailable samples and rotates before activating a combined sample',()=>{
    const calls=[],actions={focus:d=>calls.push(['focus',d]),press:()=>calls.push(['press'])};
    const controller=new Controller(actions),sample=(k,pb,df)=>({frontRotaryEncoderOperation:k,frontRotaryEncoderPushButton:pb||0,frontRotaryEncoderDeflection:df||0});
    controller.feed(sample(65535));controller.feed(sample(300,15,15));controller.feed({});controller.feed(null);
    controller.feed(sample(0,1));controller.feed(sample(0,1));assert.deepEqual(calls,[['focus',1],['press']]);
    controller.reset();controller.feed(sample(40));assert.equal(calls.length,2);
});
test('Input work keeps turns and presses ordered and rejects work queued for an old tab',async()=>{
    const calls=[];let finish;const pending=new Promise(r=>finish=r);
    const browser=Object.assign({session:'a',epoch:1,pageGeneration:1,requireAllowed(){},pipe:{send:async(method,params,session)=>{calls.push({method,session});return pending;}}},Input);
    const first=browser.inputTask(async context=>{await context.send('first');});
    const second=browser.inputTask(async context=>{await context.send('second');});
    await new Promise(r=>setImmediate(r));assert.equal(calls.length,1);
    browser.session='b';browser.pageGeneration++;finish({});
    await assert.rejects(first,/gewechselt/);await assert.rejects(second,/gewechselt/);assert.equal(calls.length,1);
    const order=[];await Promise.all([browser.inputTask(async()=>{await new Promise(r=>setImmediate(r));order.push('turn');}),browser.inputTask(async()=>order.push('press'))]);assert.deepEqual(order,['turn','press']);
});
test('Page focus rejects unbounded or malformed controller rotations',async()=>{
    for(const delta of [0,NaN,Infinity,17,-17,'1',1.5])await assert.rejects(()=>Input.focusPage.call({},delta),/Controller/);
});

test('A late previous-page command cannot hold up new input or continue a stale click',async()=>{
    const browser=new Browser({gate:{check:()=>({allowed:true})}}),calls=[];
    let release;
    const stuck=new Promise(resolve=>{release=resolve;});
    browser.session='main';
    browser.pipe={send:async method=>{calls.push(method);if(method==='old')await stuck;},close(){}};
    try{
        const old=browser.inputTask(async c=>{await c.send('old');await c.send('stale press');});
        const media=browser.mediaTask(c=>c.send('old'));
        const rejected=[old,media].map(work=>assert.rejects(work,/gewechselt/));
        await new Promise(resolve=>setImmediate(resolve));
        browser.advanceView();
        const fresh=[browser.inputTask(c=>c.send('new input')),browser.mediaTask(c=>c.send('new media'))];
        await new Promise(resolve=>setImmediate(resolve));
        assert.deepEqual(calls,['old','old','new input','new media']);
        release();await Promise.all(rejected.concat(fresh));assert(!calls.includes('stale press'));
    }finally{release();browser.destroy();}
});

test('Native input aborts queued work when its focused embedded document changes',async()=>{
    let finish;const wait=new Promise(resolve=>finish=resolve),calls=[];
    const browser=Object.assign({session:'main',epoch:1,pageGeneration:2,inputFrameGeneration:4,requireAllowed(){},pipe:{send:async method=>{calls.push(method);return wait;}}},Input);
    const first=browser.inputTask(context=>context.send('old-focus'));
    const queued=browser.inputTask(context=>context.send('must-not-type'));
    await new Promise(resolve=>setImmediate(resolve));browser.inputFrameGeneration++;finish({});
    await assert.rejects(first,/gewechselt/);await assert.rejects(queued,/gewechselt/);assert.deepEqual(calls,['old-focus']);
});

test('Hover bursts keep one waiting position and preserve click and key ordering',async()=>{
    const browser=new Browser({gate:{check:()=>({allowed:true})},viewport:{width:640,height:320}});
    const received=[];
    let release;
    const blocked=new Promise(resolve=>{release=resolve;});
    browser.session='fixture';
    browser.pipe={closed:false,send:async(method,params)=>{
        if(method==='blocked')return blocked;
        received.push(params);
        return {};
    },close(){this.closed=true;}};
    try{
        const first=browser.inputTask(context=>context.send('blocked'));
        const moves=Array.from({length:100},(_,i)=>browser.hover(i,20));
        const key=browser.key('Escape');
        const later=browser.hover(300,40);
        release();
        await Promise.all([first,...moves,key,later]);
        assert.deepEqual(received.map(value=>value.x===undefined?value.type:value.x),[99,'keyDown','keyUp',300]);
    }finally{browser.destroy();}
});
