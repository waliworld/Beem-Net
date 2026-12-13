'use strict';
// Run with MGU_BROWSER_BINARY and MGU_BROWSER_BACKEND pointing to the packaged
// Chromium launcher and backend directory. Set MGU_BASELINE_BACKEND to the
// 1.2.17 backend directory for a comparison. No external page or account.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {setTimeout:wait}=require('node:timers/promises');
const engines={after:require(path.join(process.env.MGU_BROWSER_BACKEND||path.resolve(__dirname,'../src'),'browser_session'))};
if(process.env.MGU_BASELINE_BACKEND)engines.before=require(path.join(process.env.MGU_BASELINE_BACKEND,'browser_session'));
const script='<script>const start=performance.now();Promise.all(Array.from({length:100},(_,i)=>fetch("/asset?"+i).then(r=>r.text()))).then(()=>window.loadMS=performance.now()-start)</script>';
const html='<!doctype html><meta name="viewport" content="width=device-width"><style>button{display:inline-block;width:70px;height:40px}body{margin:0}</style>'+
    script+'<button>Play</button>'.repeat(500)+'<div><span>content</span></div>'.repeat(2500);
const server=http.createServer((req,res)=>{
    const asset=req.url.startsWith('/asset');
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':asset?'text/plain':'text/html'}).end(asset?'data':html);
});
const root=fs.mkdtempSync(path.join(os.tmpdir(),'beem-load-'));
const samples={};
async function run(mode){
    const browser=new engines[mode]({binary:process.env.MGU_BROWSER_BINARY||'/usr/bin/chromium',profileRoot:root,
        gate:{check:()=>({allowed:true})},viewport:{width:1280,height:384}});
    const value=async expression=>{
        const out=await browser.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
        assert(!out.exceptionDetails);return out.result.value;
    };
    const base='http://127.0.0.1:'+server.address().port+'/';
    try{
        const tablet=mode==='after';
        await browser.setLocale('en-GB',tablet);
        await browser.start('',{viewport:{width:960,height:289,zoom:100}});
        await wait(250);
        await browser.resize(960,289,tablet?100:75);
        const data=samples[mode]||(samples[mode]={resourceBatchMs:[],selectionMs:[]});
        for(let n=0;n<10;n++){
            await browser.navigate(base+n);
            const duration=await value('new Promise(res=>{const t=setInterval(()=>{if(window.loadMS){clearInterval(t);res(loadMS);}},5)})');
            await wait(170);
            const start=performance.now();
            await browser.selectVisible();
            const elapsed=performance.now()-start;
            assert.equal(await value('document.activeElement.tagName'),'BUTTON');
            if(n){data.resourceBatchMs.push(duration);data.selectionMs.push(elapsed);}
        }
    }finally{browser.destroy();await browser.closing;}
}
function median(values){
    const sorted=values.slice().sort((a,b)=>a-b),mid=Math.floor(sorted.length/2);
    return (sorted[mid]+sorted[sorted.length-1-mid])/2;
}
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    try{
        for(const mode of engines.before?['before','after','after','before']:['after'])await run(mode);
        for(const [mode,data] of Object.entries(samples)){
            console.log(JSON.stringify({mode,samples:data.selectionMs.length,
                medianResourceBatchMs:median(data.resourceBatchMs),medianSelectionMs:median(data.selectionMs)}));
        }
    }finally{server.close();fs.rmSync(root,{recursive:true,force:true});}
})().catch(error=>{console.error(error);process.exitCode=1;});
