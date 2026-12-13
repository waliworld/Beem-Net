'use strict';
// Run in the packaged engine with an authored loopback site. Both versions
// of the page share one browser profile and use the normal input pipeline.
const assert=require('node:assert/strict'),fs=require('fs'),http=require('http'),os=require('os'),path=require('path');
const backend=process.env.MGU_BROWSER_BACKEND||path.resolve(__dirname,'../src');
const Browser=require(path.join(backend,'browser_session'));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'beem-tablet-'));
const browser=new Browser({binary:process.env.MGU_BROWSER_BINARY||'/usr/bin/chromium',profileRoot:root,
    gate:{check:()=>({allowed:true})},viewport:{width:1280,height:384}});
const requests=[],errors=[];
browser.on('fault',error=>errors.push(error.message));
const server=http.createServer((request,response)=>{
    if(request.url==='/favicon.ico'){response.writeHead(204).end();return;}
    requests.push({url:request.url,headers:request.headers});
    const embedded=request.url==='/player'?'':'<iframe src="http://localhost:'+server.address().port+'/player"></iframe>';
    response.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
    response.end('<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0}button{width:120px;height:70px}iframe{display:block}</style>'+
        '<script>window.initialWidth=innerWidth;window.taps=0</script><button onclick="if(event.isTrusted)taps++">Play</button>'+embedded);
});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function evaluate(expression,session){
    const out=await browser.pipe.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},session||browser.session);
    assert(!out.exceptionDetails,JSON.stringify(out.exceptionDetails));return out.result.value;
}
async function loaded(url){
    for(let n=0;n<100;n++){
        if(await evaluate('location.href==='+JSON.stringify(url)+'&&document.readyState==="complete"')&&
            !browser.nativeViewportReapply&&browser.relatedFrames(browser.session).length)return;
        await pause(40);
    }
    throw Error('Fixture did not finish loading');
}
async function check(url,tablet,locale){
    await loaded(url);
    const records=requests.slice(-2);
    assert.deepEqual(records.map(item=>item.url),[new URL(url).pathname,'/player']);
    const child=browser.relatedFrames(browser.session)[0];
    for(const [i,session] of [browser.session,child.session].entries()){
        const headers=records[i].headers;
        const value=await evaluate('(async()=>({ua:navigator.userAgent,hints:await navigator.userAgentData.getHighEntropyValues(["fullVersionList","formFactors"]),touch:navigator.maxTouchPoints,coarse:matchMedia("(pointer:coarse)").matches,language:navigator.language}))()',session);
        assert.equal(value.ua,headers['user-agent']);assert.equal(value.language,locale);
        assert(headers['accept-language'].startsWith(locale));
        assert.equal(value.ua.includes('Android'),tablet);assert(!value.ua.includes(' Mobile '));
        assert.equal(headers['sec-ch-ua-mobile'],'?0','A tablet is not a phone');
        assert.equal(headers['sec-ch-ua-platform'],tablet?'"Android"':'"Linux"');
        assert.equal(value.hints.platform,tablet?'Android':'Linux');
        assert(value.hints.formFactors.includes(tablet?'Tablet':'Desktop'));
        assert(value.hints.fullVersionList.some(brand=>brand.brand==='Chromium'&&brand.version===product.split('/')[1]));
        assert.equal(value.touch,tablet?5:0);assert.equal(value.coarse,tablet);
    }
}
let product;
browser.on('version',version=>{product=version;});
(async()=>{try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base='http://127.0.0.1:'+server.address().port;
    await browser.setLocale('en-GB',true);
    await browser.start(base+'/browse',{viewport:{width:960,height:289,zoom:100}});
    await check(base+'/browse',true,'en-GB');
    assert.equal(await evaluate('initialWidth'),960);
    await browser.tap(30,30);assert.equal(await evaluate('taps'),1);
    const first=browser.activeTab;
    await browser.setLocale('de-DE');await browser.newTab(base+'/second');
    await check(base+'/second',true,'de-DE');
    for(const zoom of [133,167,200]){
        const view=await browser.resize(1280,384,zoom);
        assert(Math.abs(view.width-128000/zoom)<1.01);
    }
    await browser.setLocale('en-GB',false);
    for(const tab of browser.tabs){
        assert.equal(await evaluate('navigator.userAgent',tab.session),browser.userAgent);
        for(const child of browser.relatedFrames(tab.session))assert.equal(await evaluate('navigator.maxTouchPoints',child.session),0);
    }
    assert.equal(requests.length,4,'No implicit reload on mode, locale or zoom change');
    await browser.selectTab(first);assert.equal(browser.viewport.zoom,150);
    await browser.resize(960,289,75);await browser.reload();await check(base+'/browse',false,'en-GB');
    assert.equal(await evaluate('initialWidth'),1280);
    assert.equal(requests.length,6);assert.deepEqual(errors,[]);
    console.log('Tablet headers, touch, first layout, embedded players, language, new tabs, Sharp zoom and Desktop restore passed.');
}finally{
    browser.destroy();await browser.closing;await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});
}})().catch(error=>{console.error(error);process.exitCode=1;});
