'use strict';
// Fill the native app surface, including the top of the iDrive 7 display.
const {colors}=require('./browser_theme');
const {Recorder}=require('./kit/record');
module.exports=function install(display){
    if(!display)return;
    const place=display._place.bind(display),chrome=display._drawChrome.bind(display),claim=display._claimTabs.bind(display);
    const applies=()=>display.place&&display.place.full&&display.gpu&&display.gpu.native&&display.gpu.touch;
    display._place=function(){
        place();if(!applies())return;
        const p=this.place;
        // On iDrive 8 the renderer already excludes BMW's status and climate bars.
        // Scale to that area's height and extend the logical width to fill it.
        const id8=!!(this.gpu.screen&&this.gpu.screen.w===2880&&this.gpu.screen.h===960);
        p.scale=id8?Math.floor(Math.min(p.w/1600,p.h/520)*1000)/1000:p.w/1600;
        p.ox=p.oy=p.oyTop=p.oyMid=0;
        this.browserWidth=id8?Math.floor(p.w/p.scale):1600;
        p.extra=Math.floor(p.h/p.scale-520);
        this.gpu.place(p);
        // Claim the surface before its first frame so edge taps stay in the app.
        this._claimTabs();
        this.recorders.clear();this.lastWords=null;this._layoutChanged();
    };
    display._drawChrome=function(r){
        if(!applies())return chrome(r);
        const p=this.place,c=this.chromeRec||(this.chromeRec=new Recorder(p.w,p.h));c.reset();c.tabRects=[];
        const key=this.focusKey,q=(this.pageTargets||[]).find(t=>'tgt:'+t.key===key);
        if(q)c.strokeRoundRect(q.x*p.scale+p.ox+2,q.y*p.scale+p.oy+2,q.w*p.scale-4,q.h*p.scale-4,5,3,colors.focus);
        r.xf(1,0,0).append(c).xf();this.headEnd=0;
    };
    display._claimTabs=function(rects,r){
        if(!applies())return claim(rects,r);
        this.tabs=[];const p=this.place;
        this.gpu.claim([{x:0,y:0,w:p.w/p.scale,h:p.h/p.scale}]);
    };
    display._tabList=()=>({tabs:[],sel:-1,settings:-1,badges:[]});
    display._place();
    // MainApp may keep this JS interface resident after closeState. Retire
    // the kit's center renderer, including its reconnect and grab timers.
    // Recreate only this app's connection when MAIN becomes visible again.
    if(display._mode){
        let active=true;
        const mode=display._mode.bind(display);
        display._mode=()=>{if(active)mode();};
        display.browserVisible=shown=>{
            if(shown===active)return;
            active=shown;
            if(shown){mode();return;}
            clearInterval(display.keepTimer);clearInterval(display.poll);
            clearTimeout(display.frontTimer);clearTimeout(display.showTimer);
            display.keepTimer=display.poll=display.frontTimer=display.showTimer=null;
            const gpu=display.gpu;
            display.gpu=display.last=display.lastWords=display.place=display.app=null;
            display.blocked=display.grabbing=false;
            display.recorders.clear();display.pageTargets=[];
            if(gpu){gpu.show(false);gpu.close();}
        };
    }
};
