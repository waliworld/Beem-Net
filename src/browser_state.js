'use strict';
const fs=require('fs'),path=require('path'),Policy=require('./url_policy');
const Metadata=require('./browser_metadata'),MAX_STATE=256*1024;
// The page sizes offered (per cent). Below 100 a page shows more of itself, smaller (Beem-Net; upstream: 100 and up).
const ZOOMS=[50,67,75,90,100,125,150];
const QUICK_MAX=6;
function historyURL(url){try{const parsed=new (require('url').URL)(url);for(const key of Array.from(parsed.searchParams.keys()))if(/token|auth|password|session|serverstate|nonce|^state$|^code$|^pin$/i.test(key))parsed.searchParams.delete(key);if(/token|auth|password|session|code=/i.test(parsed.hash))parsed.hash='';return parsed.href;}catch(e){return '';}}
class BrowserState{
    constructor(directory,options){
        this.deferHistory=!!(options&&options.deferHistory);
        this.file=path.join(directory,'browser-state.json');this.data={homepage:'',autoHide:false,zoom:100,clusterSize:100,historyEnabled:true,blockAds:false,tablet:true,sharp:false,passengerVideo:false,history:[],bookmarks:[],quick:[]};
        try{if(fs.statSync(this.file).size<524288){const saved=JSON.parse(fs.readFileSync(this.file,'utf8'));for(const key of Object.keys(this.data))if(saved&&Object.prototype.hasOwnProperty.call(saved,key))this.data[key]=saved[key];}}catch(e){}
        this.data.history=(Array.isArray(this.data.history)?this.data.history:[]).filter(i=>i&&Policy.allowed(i.url)).map(i=>({url:historyURL(i.url),title:Metadata.title(i.title),count:Number.isFinite(i.count)?Math.max(0,i.count):0,at:Number.isFinite(i.at)?i.at:0})).slice(0,120);
        this.data.bookmarks=(Array.isArray(this.data.bookmarks)?this.data.bookmarks:[]).filter(i=>i&&Policy.allowed(i.url)).map(i=>({url:i.url,title:Metadata.title(i.title)})).slice(0,80);
        // (Beem-Net: the pages the owner pinned to the start page's Quick access - their own choice, kept on the unit)
        this.data.quick=(Array.isArray(this.data.quick)?this.data.quick:[]).filter(i=>i&&Policy.allowed(i.url)).map(i=>({url:i.url,title:Metadata.title(i.title)})).slice(0,QUICK_MAX);
        if(!Policy.allowed(this.data.homepage))this.data.homepage='';
        if(ZOOMS.indexOf(this.data.zoom)<0)this.data.zoom=100;
        if(![50,75,100].includes(this.data.clusterSize))this.data.clusterSize=100;
        if(typeof this.data.autoHide!=='boolean')this.data.autoHide=false;
        if(typeof this.data.blockAds!=='boolean')this.data.blockAds=false;
        this.data.tablet=this.data.tablet!==false;
        this.data.passengerVideo=this.data.passengerVideo===true;
        if(typeof this.data.sharp!=='boolean')this.data.sharp=false;   // (the page's picture: 1280 px wide, or 960 - fewer to draw)
    }
    save(state=this.data){
        try{
            let encoded=JSON.stringify(state);
            if(Buffer.byteLength(encoded)>MAX_STATE){
                state=Object.assign({},state,{history:state.history.slice(),bookmarks:state.bookmarks.slice()});
                while(Buffer.byteLength(encoded)>MAX_STATE&&(state.history.length||state.bookmarks.length)){
                    if(state.history.length)state.history.pop();else state.bookmarks.pop();
                    encoded=JSON.stringify(state);
                }
                if(Buffer.byteLength(encoded)>MAX_STATE)throw new Error('State limit');
            }
            fs.writeFileSync(this.file+'.partial',encoded,{mode:0o600});
            fs.renameSync(this.file+'.partial',this.file);
            clearTimeout(this.historyTimer);this.historyTimer=null;
            if(state!==this.data)Object.assign(this.data,state);
            this.error='';return true;
        }catch(e){this.error='Browser-Einstellungen konnten nicht gespeichert werden';if(this.onError)this.onError(this.error);return false;}
    }
    set(key,value){
        if(key==='homepage'){
            if(value!==''&&!Policy.allowed(value))return false;
        }else if(key==='clusterSize'){
            if(![50,75,100].includes(value))return false;
        }else if(key==='zoom'){
            if(ZOOMS.indexOf(value)<0)return false;
        }else if(!['autoHide','historyEnabled','blockAds','sharp','tablet'].includes(key)||typeof value!=='boolean')return false;
        return this.data[key]===value||this.save(Object.assign({},this.data,{[key]:value}));
    }
    setPassengerVideo(enabled){
        if(enabled===false){this.data.passengerVideo=false;return this.save();}
        return enabled===true&&this.save(Object.assign({},this.data,{passengerVideo:true}));
    }
    clearHistory(){this.data.history=[];this.save();}
    flushHistory(){
        if(!this.historyTimer)return;
        clearTimeout(this.historyTimer);this.historyTimer=null;this.save();
    }
    visit(url,title,count){
        if(!Policy.allowed(url)||!this.data.historyEnabled)return;
        url=historyURL(url);if(!url)return;
        const now=Date.now(),old=this.data.history.find(i=>i.url===url),entry=old||{url,count:0};
        // A history refresh after load often repeats the current title.
        // Keep the timestamp of the visit and avoid rewriting the whole file.
        if(count===false&&old&&old===this.data.history[0]&&(!title||old.title===String(title).slice(0,140)))return;
        if(!old||(count!==false&&now-old.at>2000))entry.count++;
        entry.at=now;if(title)entry.title=String(title).slice(0,140);
        this.data.history=[entry].concat(this.data.history.filter(i=>i!==entry)).slice(0,120);
        // Navigation, title and SPA URL updates often arrive together. Keep
        // the library live, but write at most once per burst on the head unit.
        if(!this.deferHistory)this.save();
        else if(!this.historyTimer)this.historyTimer=setTimeout(()=>this.flushHistory(),350);
    }
    bookmarked(url){return this.data.bookmarks.some(i=>i.url===url);}
    toggleBookmark(url,title){
        if(!Policy.allowed(url))return false;
        const bookmarks=this.bookmarked(url)?this.data.bookmarks.filter(i=>i.url!==url):
            [{url,title:Metadata.title(title||url)}].concat(this.data.bookmarks).slice(0,80);
        return this.save(Object.assign({},this.data,{bookmarks}));
    }
    pinned(url){return this.data.quick.some(i=>i.url===url);}
    // Pin and unpin only take effect when the updated list can be saved.
    toggleQuick(url,title){
        if(!Policy.allowed(url))return '';
        const previous=this.data.quick,removing=this.pinned(url);
        if(!removing&&previous.length>=QUICK_MAX)return 'full';
        const quick=removing?previous.filter(i=>i.url!==url):previous.concat({url,title:Metadata.title(title||url)});
        if(!this.save(Object.assign({},this.data,{quick})))return 'failed';
        return removing?'removed':'pinned';
    }
    frequent(){return this.data.history.slice().sort((a,b)=>b.count-a.count||b.at-a.at).slice(0,9);}
}
function inputURL(value){
    const v=String(value||'').trim();if(!v)return null;
    if(Policy.addressLike(v))return Policy.normalize(v);
    return 'https://www.google.com/search?q='+encodeURIComponent(v);
}
module.exports={BrowserState,inputURL,ZOOMS,QUICK_MAX};
