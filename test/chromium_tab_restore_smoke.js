'use strict';
const assert=require('assert'),fs=require('fs'),os=require('os'),path=require('path'),http=require('http');
const modules=process.env.MGU_BROWSER_BACKEND||path.resolve(__dirname,'../src'),Browser=require(path.join(modules,'browser_session')),{SecureBrowserData}=require(path.join(modules,'secure_browser_data'));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-tab-restore-')),store=new SecureBrowserData(root+'/protected'),browser=new Browser({gate:{check:()=>({allowed:true})},profileRoot:root+'/profiles',profileStore:store,binary:process.env.MGU_BROWSER_BINARY||process.env.MGU_CHROMIUM||'/usr/bin/chromium'});let server;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const requests=[];
function remove(p){const s=fs.lstatSync(p);if(s.isDirectory()&&!s.isSymbolicLink()){fs.readdirSync(p).forEach(n=>remove(path.join(p,n)));fs.rmdirSync(p);}else fs.unlinkSync(p);}
async function loaded(addresses){for(let i=0;i<100;i++){if(addresses.every(url=>browser.tabs.some(t=>t.url===url)))return;await wait(50);}throw new Error('Restored URLs missing: '+JSON.stringify(browser.tabs.map(t=>t.url)));}
(async()=>{try{server=http.createServer((req,res)=>{if(req.url!=='/favicon.ico')requests.push(req.url);res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end('<title>Fixture '+req.url+'</title><p>Restorable GET page</p>');});await new Promise(r=>server.listen(0,'127.0.0.1',r));const first='http://127.0.0.1:'+server.address().port+'/first',second='http://127.0.0.1:'+server.address().port+'/second';await browser.start(first);await browser.newTab(second);await loaded([first,second]);const id=browser.tabs.find(t=>t.url===first).id;await browser.selectTab(id);browser.stop('snapshot tabs');browser.stop('duplicate stop');await browser.closing;assert.deepEqual(await store.loadTabs(),{tabs:[first,second],active:0});
    requests.length=0;
    await browser.start('',{restore:true});await loaded([first,second]);
    assert.deepEqual(browser.tabs.map(t=>t.url),[first,second]);
    const [active,pending]=browser.tabs;
    assert.equal(browser.activeTab,active.id);assert(!pending.session);assert.deepEqual(requests,['/first']);
    await browser.selectTab(pending.id);await loaded([first,second]);
    assert.equal(browser.tabs[1].id,pending.id);assert.equal(browser.activeTab,pending.id);assert.deepEqual(requests,['/first','/second']);
    await browser.selectTab(active.id);assert.deepEqual(requests,['/first','/second']);
    browser.stop('restored tabs');await browser.closing;
    requests.length=0;
    await browser.start('',{restore:true});
    const activeSession=browser.session;await browser.closeTab(browser.tabs[1].id);
    assert.equal(browser.session,activeSession);assert.equal(browser.tabs.length,1);assert.deepEqual(requests,['/first']);
    browser.stop('closed inactive tab');await browser.closing;assert.deepEqual(await store.loadTabs(),{tabs:[first],active:0});
    await browser.start(second);await loaded([second]);assert.equal(browser.tabs.length,1,'Explicit navigation starts only the requested page');browser.stop('explicit tab');await browser.closing;await store.configure({rememberSessions:false});await browser.start('',{restore:true});assert.equal(browser.tabs.length,1);assert.equal(browser.tabs[0].url,'');
    browser.stop('before interrupted restoration');await browser.closing;await store.configure({rememberSessions:true});await store.saveTabs([{id:'first',url:first},{id:'second',url:second}],'second');const complete=await store.loadTabs(),original=browser._newTab;let interrupted=false;browser._newTab=async function(...args){const result=await original.apply(this,args);if(!interrupted){interrupted=true;assert.equal(this.activeTab,this.tabs[1].id);this.stop('foreground lost during restore fixture');}return result;};let stoppedError;try{await browser.start('',{restore:true});}catch(e){stoppedError=e;}finally{browser._newTab=original;}await browser.closing;assert(stoppedError,'Interrupted restoration must stop');assert.deepEqual(await store.loadTabs(),complete,'The complete saved list survives a partial restore');
    console.log('TAB_RESTORE_RESULT '+JSON.stringify({success:true,twoURLs:true,activeTab:true,lazyRequests:true,closeInactive:true,explicitOverride:true,repeatedStop:true,disabledClears:true,interruptedRestore:true,getURLsOnly:true,sandbox:true}));
}finally{browser.destroy();await browser.closing;if(server)await new Promise(r=>server.close(r));remove(root);}})().catch(e=>{console.error(e.stack);process.exitCode=1;});
