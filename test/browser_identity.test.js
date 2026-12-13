'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Identity=require('../src/browser_identity'),Pages=require('../src/browser_pages');
const ua='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
test('Tablet mode uses the running Chrome version and tablet Client Hints without a phone token',()=>{
    const params=Identity.siteOverride('en-GB',true,ua);
    assert.equal(params.userAgent,ua.replace('X11; Linux x86_64','Linux; Android 10; K'));
    assert.equal(params.userAgentMetadata.platform,'Android');assert.equal(params.userAgentMetadata.mobile,false);
    assert.deepEqual(params.userAgentMetadata.formFactors,['Tablet']);
    assert.equal(params.acceptLanguage,'en-GB,en;q=0.9');
    assert.deepEqual(Identity.siteOverride('en-GB',false,ua),Identity.localeOverride('en-GB'));
    assert.throws(()=>Identity.siteOverride('en-GB',true,ua+'\r\nHeader'),/identity/);
});
test('Mode and language propagate to live tabs and embedded frames without loading a page',async()=>{
    const calls=[],pipe={send:async(method,params,session)=>calls.push({method,params,session})};
    const browser=Object.assign({},Pages,{requireAllowed(){},userAgent:ua,pipe,epoch:4,
        tabs:[{session:'main'},{session:'detached',detachedSession:'detached'},{saved:true}],
        permissionFrameOwners:new Map([['player',{pipe,epoch:4}],['old',{pipe,epoch:3}]])});
    await assert.rejects(browser.setLocale('en-GB','false'),/mode/);assert.equal(calls.length,0);
    for(const [language,tablet] of [['en-GB',true],['de-DE',undefined],['de-DE',false]]){
        calls.length=0;await browser.setLocale(language,tablet);
        const requests=calls.filter(call=>call.method==='Network.setUserAgentOverride');
        assert.deepEqual(requests.map(call=>call.session),['main','player']);
        assert(requests.every(call=>call.params.userAgent.includes('Android')===(tablet!==false)&&call.params.acceptLanguage.startsWith(language)));
        const touches=calls.filter(call=>call.method==='Emulation.setTouchEmulationEnabled');
        assert.equal(touches.length,2);assert(touches.every(call=>call.params.enabled===(tablet!==false)));
        assert(!calls.some(call=>call.method.startsWith('Page.')));
    }
});
test('The observed engine identity is preserved without fabricated UA or Client Hints',()=>{
    assert.deepEqual(Identity.create({userAgent:ua,product:'Chrome/156.0.8078.79'}),{userAgent:ua});
    const different=ua.replace('Chrome/','HeadlessChrome/');
    assert.equal(Identity.create({userAgent:different}).userAgent,different,'Changing launch architecture is separate from rewriting identity');
    assert.throws(()=>Identity.create({userAgent:'bad\r\nheader'}),/identity/);
    assert.throws(()=>Identity.create({}),/identity/);
});
test('Locale selection changes language while clearing every CDP identity override',async()=>{
    const calls=[],browser={locale:'de-DE',userAgent:'must-not-be-applied',userAgentMetadata:{brands:[{brand:'must-not-be-applied'}]}};
    await Pages.applyLocale.call(browser,'tab-session',{send:async(method,params,session)=>{calls.push({method,params,session});}});
    assert.deepEqual(calls[0],{method:'Network.setUserAgentOverride',params:{userAgent:'',acceptLanguage:'de-DE,de;q=0.9'},session:'tab-session'});
    assert.deepEqual(calls[1],{method:'Emulation.setLocaleOverride',params:{locale:'de-DE'},session:'tab-session'});
    assert.deepEqual(Identity.languages('en-GB'),['en-GB','en']);
    assert.deepEqual(Identity.localeOverride('de'),{userAgent:'',acceptLanguage:'de'});
    assert.throws(()=>Identity.localeOverride('de-DE\r\nX-Test: unsafe'),/locale/);
});
