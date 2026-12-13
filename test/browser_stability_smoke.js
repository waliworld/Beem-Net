'use strict';
// Run against the packaged Chromium engine using a local fixture and no accounts.
const assert=require('node:assert/strict'),fs=require('fs'),http=require('http'),os=require('os'),path=require('path');
const Browser=require(process.env.MGU_BROWSER_BACKEND||'../src/browser_session');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'beem-stability-'));
let visits=0;
const server=http.createServer((req,res)=>{
    if(req.url==='/favicon.ico'){res.writeHead(204).end();return;}
    visits++;
    res.writeHead(200,{'Content-Type':'text/html'}).end(`<!DOCTYPE html>
<style>button:focus{outline:0!important} [role=dialog]{position:fixed;inset:25%;background:#eee;padding:25px}</style>
<button id=outside>Browse</button><section role=dialog aria-modal=true>
<button id=play>Play</button> <button id=details>Details</button></section>
<script>window.resizeCount=0;window.activated='';addEventListener('resize',()=>resizeCount++);
document.querySelector('section').addEventListener('click',event=>activated=event.target.id);</script>`);
});
const browser=new Browser({binary:process.env.MGU_BROWSER_BINARY||'/usr/bin/chromium',profileRoot:root,gate:{check:()=>({allowed:true})},viewport:{width:960,height:300}});
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const until=async(check,label)=>{for(let i=0;i<120;i++){if(check())return;await pause(25);}assert.fail(label);};
const evaluate=async(expression,userGesture=false)=>{
    const result=await browser.send('Runtime.evaluate',{expression,returnByValue:true,userGesture});
    assert(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value;
};
(async()=>{
    const locations=[],documents=[],frames=[];
    browser.on('location',url=>locations.push(url));browser.on('navigation',url=>documents.push(url));
    browser.on('frame',frame=>{frames.push(frame.width);});
    try{
        await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
        const url='http://127.0.0.1:'+server.address().port+'/browse';
        await browser.start(url);await until(()=>documents.includes(url)&&frames.length>0,'Initial document/screencast did not start');
        await browser.resize(960,300,75);await until(()=>!browser.nativeViewportReapply,'Navigation viewport did not settle');
        await pause(150);
        const baseline=await evaluate('[innerWidth,innerHeight,devicePixelRatio,resizeCount]');
        const original=browser.activeTab;
        await browser.selectVisible();assert.equal(await evaluate('document.activeElement.id'),'play','The modal gets focus before links behind it');
        assert(await evaluate('parseFloat(getComputedStyle(play).outlineWidth)>=2'),'The highlight is visible even when the page hides focus outlines');
        await evaluate('history.pushState({},"","?preview=1");history.replaceState({},"","?preview=2")');
        await until(()=>locations.at(-1)===url+'?preview=2','History changes did not reach the frontend');
        await browser.resize(960,300,75,768);
        await until(()=>frames.includes(768),'Chromium did not produce the smaller capture');
        await browser.focusPage(1);assert.equal(await evaluate('document.activeElement.id'),'details');
        assert.equal(await evaluate('play.style.outlineWidth'),'','Leaving a control restores its original style');
        await browser.pressPage();assert.equal(await evaluate('activated'),'details','Press activates the displayed choice');
        await browser.resize(960,300,75,640);
        await until(()=>frames.includes(640),'Chromium did not produce the reduced capture');
        assert.deepEqual(await evaluate('[innerWidth,innerHeight,devicePixelRatio,resizeCount]'),baseline);
        assert.equal(visits,1,'Changing capture and the history URL must not reload the page');
        assert.equal(documents.length,1);

        const prompt='setTimeout(()=>{confirm("Allow pop-ups?");window.dismissed=(window.dismissed||0)+1;},20);true';
        await evaluate(prompt);
        await until(()=>browser.dialogState(),'The first website prompt did not appear');
        await browser.dialogReply(browser.dialogState().id,false,'');
        await evaluate(prompt);await pause(180);
        assert.equal(browser.dialogState(),null,'An identical unsolicited repeat stays closed');
        assert.equal(await evaluate('dismissed'),2);
        await pause(5100);
        await evaluate('setTimeout(()=>window.open("about:blank","automatic"),30);true');await pause(250);
        assert.equal(browser.activeTab,original,'An automatic popup must not take over the visible tab');
        assert.equal(await evaluate('!!window.open("about:blank","user-opened")',true),true);
        await until(()=>browser.activeTab!==original,'A user-initiated popup must still open');
        assert.equal(await evaluate('!!window.opener'),true);
        console.log('Chromium stability: capture sizes, stable viewport and history, modal highlighting and activation, repeated prompts and popup behavior passed.');
    }finally{browser.destroy();await browser.closing;await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
