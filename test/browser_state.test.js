'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {BrowserState,inputURL}=require('../src/browser_state');
test('Tablet mode defaults on after an upgrade and keeps the saved Desktop choice',()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'beem-tablet-'));
    try{
        const settings=new BrowserState(dir);
        assert.equal(settings.data.tablet,true);
        for(const tablet of [undefined,'desktop',0]){
            fs.writeFileSync(settings.file,JSON.stringify({tablet,zoom:125}));
            const restored=new BrowserState(dir);
            assert.equal(restored.data.tablet,true);assert.equal(restored.data.zoom,125);
            assert.equal(restored.set('tablet',tablet),false);
        }
        assert(settings.set('tablet',false));assert.equal(new BrowserState(dir).data.tablet,false);
        assert(settings.set('tablet',true));assert.equal(new BrowserState(dir).data.tablet,true);
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('The frontend batches history updates, flushes before shutdown and saves explicit changes immediately',t=>{
    t.mock.timers.enable({apis:['setTimeout']});
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'beem-history-burst-'));
    try{
        const store=new BrowserState(dir,{deferHistory:true}),url='https://example.org/';
        for(let i=0;i<60;i++)store.visit(url,'Page '+i,false);
        assert.equal(store.data.history[0].title,'Page 59');assert(!fs.existsSync(store.file));
        t.mock.timers.tick(350);assert.equal(new BrowserState(dir).data.history[0].title,'Page 59');
        store.visit(url,'Page 60',false);store.set('tablet',false);
        assert.equal(new BrowserState(dir).data.history[0].title,'Page 60');assert.equal(store.historyTimer,null);
        store.visit(url,'Page 61',false);store.flushHistory();
        assert.equal(new BrowserState(dir).data.history[0].title,'Page 61');
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('browser preferences, bounded history and bookmarks survive reopening',()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-browser-state-'));
    try{
        const s=new BrowserState(dir);assert.equal(s.data.homepage,'');s.set('homepage','https://example.net/');s.set('zoom',125);
        s.visit('https://example.net/','');s.visit('https://example.net/','Leon',false);assert.equal(s.frequent()[0].count,1);assert.equal(s.frequent()[0].title,'Leon');
        s.toggleBookmark('https://example.net/','Leon');
        const reopened=new BrowserState(dir);assert.equal(reopened.data.homepage,'https://example.net/');assert.equal(reopened.data.zoom,125);assert(reopened.bookmarked('https://example.net/'));
        reopened.toggleBookmark('https://example.net/');assert(!new BrowserState(dir).bookmarked('https://example.net/'));
        for(let i=0;i<140;i++)s.visit('https://example.org/'+i,'Page '+i);assert.equal(s.data.history.length,120);
        s.visit('javascript:alert(1)','bad');assert.equal(s.data.history.length,120);
        s.visit('https://example.org/login?serverState=fixture-private&lang=de#access_token=fixture','Login');assert.equal(s.data.history[0].url,'https://example.org/login?lang=de');
        s.set('historyEnabled',false);s.clearHistory();s.visit('https://example.org/no-history','Private');assert.equal(s.data.history.length,0);assert.equal(new BrowserState(dir).data.historyEnabled,false);
    }finally{
        assert.equal(path.dirname(fs.realpathSync(dir)),fs.realpathSync(os.tmpdir()));assert(path.basename(dir).startsWith('mgu-browser-state-'));fs.rmSync(dir,{recursive:true});
    }
});
test('address bar distinguishes HTTPS domains and ordinary search terms',()=>{
    assert.equal(inputURL('example.net/leistungen'),'https://example.net/leistungen');
    assert.equal(inputURL('BMW iDrive'),'https://www.google.com/search?q=BMW%20iDrive');
    assert.equal(inputURL('youtube'),'https://www.google.com/search?q=youtube');
    assert.equal(inputURL('javascript:alert(1)'),null);assert.equal(inputURL(''),null);
});
test('address entry preserves explicit HTTP, host ports and IPv6 without treating hosts as schemes',()=>{
    for(const [input,url] of [
        ['http://example.org:8080/login','http://example.org:8080/login'],
        ['example.org:8443/path','https://example.org:8443/path'],
        ['localhost:8080/','https://localhost:8080/'],
        ['localhost?status=1','https://localhost/?status=1'],
        ['printer:9000/status','https://printer:9000/status'],
        ['[::1]:8080/status','https://[::1]:8080/status'],
        ['2001:db8::1/status','https://[2001:db8::1]/status'],
        ['::1','https://[::1]/']
    ])assert.equal(inputURL(input),url,input);
    for(const input of ['javascript:8080','data:80','file:443','chrome://version','http://u:p@example.org/','localhost:65536/'])assert.equal(inputURL(input),null,input);
    assert.equal(inputURL('printer status'),'https://www.google.com/search?q=printer%20status');
});
test('HTTP and custom-port history, bookmarks and homepage survive reopening',()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-browser-web-state-'));
    try{
        const s=new BrowserState(dir),url='http://localhost:8080/status';
        s.set('homepage',url);s.toggleBookmark(url,'Local status');s.visit(url+'?lang=de&auth=private','Local status');
        const reopened=new BrowserState(dir);assert.equal(reopened.data.homepage,url);assert(reopened.bookmarked(url));
        assert.equal(reopened.data.history[0].url,url+'?lang=de','Sensitive query values remain excluded from HTTP history');
        assert.equal(reopened.data.history[0].title,'Local status');
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('content blocking defaults off while existing explicit preferences survive',()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-browser-blocking-state-'));
    try{
        const fresh=new BrowserState(dir);assert.equal(fresh.data.blockAds,false);
        fresh.set('blockAds',true);assert.equal(new BrowserState(dir).data.blockAds,true);
        fresh.set('blockAds',false);assert.equal(new BrowserState(dir).data.blockAds,false);
        fs.writeFileSync(path.join(dir,'browser-state.json'),JSON.stringify({blockAds:'invalid'}));
        assert.equal(new BrowserState(dir).data.blockAds,false,'Malformed old data does not opt into blocking');
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('the passenger acknowledgement requires an explicit saved opt-in',()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mgu-browser-passenger-state-'));
    try{
        const settings=new BrowserState(dir);
        assert.equal(settings.data.passengerVideo,false);
        assert.equal(settings.setPassengerVideo('true'),false);
        fs.mkdirSync(settings.file+'.partial');
        assert.equal(settings.setPassengerVideo(true),false);
        assert.equal(settings.data.passengerVideo,false);
        fs.rmdirSync(settings.file+'.partial');
        assert.equal(settings.setPassengerVideo(true),true);
        assert.equal(new BrowserState(dir).data.passengerVideo,true);
        assert.equal(settings.setPassengerVideo(false),true);
        assert.equal(new BrowserState(dir).data.passengerVideo,false);
        fs.writeFileSync(settings.file,JSON.stringify({passengerVideo:1}));
        assert.equal(new BrowserState(dir).data.passengerVideo,false);
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('Repeated navigation metadata leaves the current history file alone',()=>{
    const store=new BrowserState(os.tmpdir()+'/beem-history-unused');let saves=0;
    store.save=()=>saves++;
    store.visit('https://example.org/','Example');
    for(let n=0;n<50;n++)store.visit('https://example.org/','Example',false);
    assert.equal(saves,1);
    store.visit('https://example.org/','Updated',false);
    assert.equal(saves,2);assert.equal(store.data.history[0].title,'Updated');
});

test('A failed preferences write keeps the last saved home page and bookmarks',()=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'beem-preferences-'));
    try{
        const s=new BrowserState(dir),url='https://example.org/';
        assert.equal(s.set('homepage',url),true);
        assert.equal(s.toggleBookmark(url,'Page'),true);
        fs.mkdirSync(s.file+'.partial');
        assert.equal(s.set('homepage',''),false);
        assert.equal(s.set('blockAds',true),false);
        assert.equal(s.toggleBookmark(url),false);
        assert.equal(s.data.homepage,url);
        assert.equal(s.data.blockAds,false);
        assert(s.bookmarked(url));
        assert.deepEqual(new BrowserState(dir).data,s.data);
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
