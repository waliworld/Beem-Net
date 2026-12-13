'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),EE=require('events');
const Pages=require('../src/browser_pages');
test('Tab setup activates each domain once and requests no DevTools response cache',async()=>{
    const {b,calls}=fixture();
    Object.assign(b,require('../src/browser_permissions'),require('../src/browser_auth'),require('../src/browser_media'),
        {fileEvent(){},locale:'en-GB',userAgent:'Mozilla/5.0 (X11; Linux x86_64) Chrome/156.0.0.0 Safari/537.36',tablet:true});
    await b._initializeTabSession(b.tabs[0],b.pipe,b.epoch);
    for(const method of ['Page.enable','Runtime.enable','Network.enable','WebAudio.enable','Fetch.enable',
        'Page.setInterceptFileChooserDialog','Runtime.addBinding','Network.setUserAgentOverride','Emulation.setTouchEmulationEnabled']){
        assert.equal(calls.filter(call=>call.method===method).length,1,method);
    }
    const config=calls.find(call=>call.method==='Network.enable').params;
    assert.equal(config.maxTotalBufferSize,0);assert.equal(config.maxResourceBufferSize,0);assert.equal(config.maxPostDataSize,1);
});
function fixture(){
    const calls=[],b=Object.assign(new EE(),Pages,require('../src/browser_performance'),{options:{},pipe:{send:async(method,params,session)=>{calls.push({method,params,session});return {}; }},epoch:1,tabQueue:Promise.resolve(),tabs:[{id:'tab-1',target:'opener',session:'session-1'}],activeTab:'tab-1',requireAllowed(){}});
    b.on('fault',e=>calls.push({fault:e.message}));
    b._attachTab=async(target,info)=>{calls.push({attached:target,info});b.tabs.push({id:target,target,session:target});b.activeTab=target;};
    b._selectTab=async id=>{b.activeTab=id;};b._newTab=async()=>{b.tabs.push({id:'replacement',target:'replacement'});b.activeTab='replacement';};
    return {b,calls};
}
const created=(id,opener='opener')=>({method:'Target.targetCreated',params:{targetInfo:{targetId:id,openerId:opener,type:'page',url:'https://example.org/',title:'Popup'}}});
const destroyed=id=>({method:'Target.targetDestroyed',params:{targetId:id}});
test('Popup adoption preserves the actual opener target and ignores unrelated pages',async()=>{
    const {b,calls}=fixture();b.targetEvent(created('unrelated','not-ours'));assert.equal(b.pendingPopups.size,0);
    b.targetEvent(created('popup'));b.targetEvent(created('popup'));await b.tabQueue;
    assert.equal(b.tabs.length,2);assert.equal(b.activeTab,'popup');assert.equal(calls.filter(x=>x.attached).length,1);assert.equal(calls.find(x=>x.attached).attached,'popup');
});
test('Chromium-reported unsolicited popups close without taking over the open tab',async()=>{
    const {b,calls}=fixture();b.permissionOwner=()=>({target:'opener'});
    b.windowOpening({sessionId:'session-1',params:{url:'https://example.org/',userGesture:false}});
    b.targetEvent(created('automatic-popup'));await b.tabQueue;
    assert.equal(b.activeTab,'tab-1');assert.equal(b.tabs.length,1);
    assert(calls.some(call=>call.method==='Target.closeTarget'&&call.params.targetId==='automatic-popup'));
});
test('A blocked popup request cannot swallow a later user-initiated popup',async()=>{
    const {b}=fixture();b.permissionOwner=()=>({target:'opener'});
    for(const userGesture of [false,true])b.windowOpening({sessionId:'session-1',params:{url:'https://example.org/',userGesture}});
    b.targetEvent(created('user-popup'));await b.tabQueue;
    assert.equal(b.activeTab,'user-popup');assert.equal(b.tabs.length,2);
});
test('Popup queue respects the eight-tab limit and discards targets closed before adoption',async()=>{
    const {b,calls}=fixture();let unblock;b.tabQueue=new Promise(r=>unblock=r);
    b.targetEvent(created('short-lived'));b.targetEvent(destroyed('short-lived'));
    for(let i=0;i<9;i++)b.targetEvent(created('popup-'+i));
    assert.equal(b.pendingPopups.size,7);assert.equal(calls.filter(x=>x.method==='Target.closeTarget').length,2);
    unblock();await b.tabQueue;assert.equal(b.tabs.length,8);assert(!calls.some(x=>x.attached==='short-lived'));
});
test('Closing a page from JavaScript selects a surviving tab and replaces the last tab',async()=>{
    const {b}=fixture();b.targetEvent(created('popup'));await b.tabQueue;b.targetEvent(destroyed('popup'));await b.tabQueue;
    assert.equal(b.activeTab,'tab-1');assert.equal(b.tabs.length,1);
    b.targetEvent(destroyed('opener'));await b.tabQueue;assert.equal(b.activeTab,'replacement');assert.equal(b.tabs.length,1);
});
test('normal tab close asks native Page.close and preserves focus/files/media until actual destruction',async()=>{
    const {b,calls}=fixture(),tab=b.tabs[0],cleanup=[];
    for(const name of ['clearFileChooser','releaseFileUploads','clearAccessibleMedia','clearDialogs'])b[name]=session=>cleanup.push({name,session});
    assert.deepEqual(await b.closeTab(tab.id),{closing:true});assert.deepEqual(b.tabs,[tab]);assert.equal(b.activeTab,tab.id);assert.equal(cleanup.length,0);assert.equal(tab.closeRequested,true);
    assert.deepEqual(calls.find(call=>call.method==='Page.close'),{method:'Page.close',params:{},session:tab.session});assert(!calls.some(call=>call.method==='Target.closeTarget'));
    assert.deepEqual(await b.closeTab(tab.id),{pending:true});assert.equal(calls.filter(call=>call.method==='Page.close').length,1,'Duplicate close cannot bypass native beforeunload');
    b.targetEvent(destroyed(tab.target));await b.tabQueue;assert.equal(b.activeTab,'replacement');assert.equal(b.tabs.length,1);assert.equal(cleanup.length,4);assert(cleanup.every(call=>call.session===tab.session));
});
test('native target destruction during close can drain the tab queue without waiting on itself',{timeout:1000},async()=>{
    const {b}=fixture();b.pipe.send=async method=>{if(method==='Page.close')b.targetEvent(destroyed('opener'));return {};};
    await b.closeTab('tab-1');await b.tabQueue;assert.equal(b.tabs.length,1);assert.equal(b.activeTab,'replacement');
});
test('Popup queued before browser shutdown cannot attach to a new engine',async()=>{
    const {b,calls}=fixture();let unblock;b.tabQueue=new Promise(r=>unblock=r);b.targetEvent(created('old-popup'));b.epoch++;unblock();await b.tabQueue;
    assert(!calls.some(x=>x.attached));
});
test('A target created before stop/restart cannot attach through the replacement pipe',async()=>{
    const {b,calls}=fixture();let finish;b.pipe.send=async()=>new Promise(r=>finish=r);b._newTab=Pages._newTab;
    const creating=b._newTab('');b.epoch++;b.pipe={send:async()=>({})};finish({targetId:'stale-target'});
    await assert.rejects(creating,/abgebrochen/);assert(!calls.some(x=>x.attached));
});
test('Failed navigation in a newly selected tab restores the previous tab',async()=>{
    const {b}=fixture();b._attachTab=Pages._attachTab;b.tabNext=1;b.applyLocale=async()=>{};b.installVideoFit=async()=>{};
    b.pipe.send=async(method)=>method==='Target.attachToTarget'?{sessionId:'popup-session'}:{};
    b.navigate=async()=>{throw new Error('fixture-navigation-failed');};
    await assert.rejects(()=>b._attachTab('failed',{},'https://example.org/'),/fixture-navigation-failed/);
    assert.equal(b.activeTab,'tab-1');assert.equal(b.tabs.length,1);
});
test('Renderer-shared popup locale conflict is tolerated, other errors stay visible',async()=>{
    const {b}=fixture();b.locale='de-DE';let called=0;
    await Pages.applyLocale.call(b,'popup-session',{send:async(method)=>{called++;if(method==='Emulation.setLocaleOverride')throw new Error('Another locale override is already in effect');}});assert.equal(called,2);
    await assert.rejects(()=>Pages.applyLocale.call(b,'popup-session',{send:async()=>{throw new Error('fixture-protocol-error');}}),/fixture-protocol-error/);
});
test('Active tab focus emulation follows selection and blank popup remains a webpage',async()=>{
    const {b,calls}=fixture();b._selectTab=Pages._selectTab;b.session='session-1';b.viewport={width:960,height:540};b.performance={codec:'png-js'};
    b.resize=async()=>{};b.scheduleNavigation=()=>{};b.inspectInput=()=>{};
    b.tabs.push({id:'popup',target:'popup',session:'popup-session',url:'',popup:true});
    let selected;b.on('tabSelected',t=>selected=t);await b._selectTab('popup');
    assert.equal(selected.popup,true);assert.equal(selected.url,'');
    assert.deepEqual(calls.filter(x=>x.method==='Emulation.setFocusEmulationEnabled').map(x=>x.params.enabled),[false,true]);
});
test('A pending tab selection cannot act on a replacement engine after shutdown',async()=>{
    const {b}=fixture();b._selectTab=Pages._selectTab;b.session='session-1';b.tabs.push({id:'second',target:'second',session:'second-session'});
    let finish,replacementCalls=0;b.pipe.send=async()=>new Promise(r=>finish=r);
    const selecting=b._selectTab('second');b.epoch++;b.tabs=[];b.pipe={send:async()=>{replacementCalls++;return {};}};finish({});
    await assert.rejects(selecting,/abgebrochen/);assert.equal(replacementCalls,0);
});

test('Repeated tab metadata skips IPC and title-only changes skip encrypted session writes',()=>{
    const {b}=fixture();let updates=0,saves=0;
    b.on('tabs',()=>updates++);b.checkpointTabs=()=>saves++;
    b.emitTabs();b.emitTabs();
    b.tabs[0].loading=true;b.emitTabs();b.tabs[0].title='Live';b.emitTabs();b.emitTabs();
    assert.deepEqual([updates,saves],[3,1]);
    b.tabs[0].url='https://example.org';b.emitTabs();
    assert.deepEqual([updates,saves],[4,2]);
});
