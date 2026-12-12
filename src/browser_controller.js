'use strict';

// The renderer reports numeric FrontCCU fields. BMW's signal subscription
// may instead return the SDK's named enum values.
const dirs={1:'up',2:'up',4:'right',5:'right',7:'down',8:'down',10:'left',11:'left'};
const names={NORD:'up',OST:'right',SUED:'down',WEST:'left'};
function direction(value){
    const match=/^(NORD|OST|SUED|WEST)_(KURZ|LANG)_GEDRUECKT$/.exec(value);
    return match?names[match[1]]:dirs[Number(value)]||null;
}
function unavailable(value){return value===15||value==='15'||value==='SIGNAL_UNGUELTIG';}
function sample(v){
    if(!v||typeof v!=='object')return null;
    const k=v.frontRotaryEncoderOperation,pb=v.frontRotaryEncoderPushButton,df=v.frontRotaryEncoderDeflection;
    if((typeof k!=='number'&&!/^[0-9]{1,5}$/.test(k))||!Number.isInteger(Number(k))||k<0||k>65535||
        pb==null||df==null||unavailable(pb)&&unavailable(df))return null;
    return {k:Number(k),down:Number(pb)===1||Number(pb)===2||/^DREHGEBER_(KURZ|LANG)_GEDRUECKT$/.test(pb),tilt:direction(df)};
}
class BrowserController {
    constructor(actions){this.actions=actions;this.reset();}
    reset(){this.last=null;this.rendererAt=-Infinity;}
    feed(v,signal){
        const now=sample(v);
        if(!now)return;
        const stamp=process.uptime();
        // Prefer the renderer when both paths deliver the same physical input.
        if(signal&&stamp-this.rendererAt<1)return;
        if(!signal)this.rendererAt=stamp;
        const old=this.last;
        this.last=now;
        // The initial signal getter can be a held button from opening the app.
        if(signal&&!old)return;
        const delta=old?((now.k-old.k+32768)&65535)-32768:0;
        const press=now.down&&!(old&&old.down);
        const tilt=now.tilt&&(!old||old.tilt!==now.tilt)?now.tilt:null;
        if(tilt==='left')return this.actions.toolbar();
        if(tilt==='right')return this.actions.keyboard();
        if(tilt==='up'||tilt==='down')return this.actions.scroll(tilt==='up'?-220:220);
        // The kit accepts bursts up to 64 detents. Keep each browser request
        // within its existing limit, and order the press after all the turns.
        if(Math.abs(delta)<=64){
            for(let left=delta;left;){
                const step=Math.max(-16,Math.min(16,left));
                this.actions.focus(step);left-=step;
            }
        }
        if(press)this.actions.press();
    }
    connect(ctx,bridge,active,emulator){
        let closed=false,grabbed=false,subscription;
        const enabled=()=>!closed&&active()&&!(ctx.display&&(ctx.display.blocked||ctx.display.sheet));
        const input=(v,signal)=>{
            if(!enabled()){this.reset();return !(ctx.display&&ctx.display.sheet);}
            this.feed(v,signal);return true;
        };
        const renderer=v=>input(v,false);
        bridge.setControllerHandler(renderer);
        if(ctx.controller&&ctx.controller.onInput)ctx.controller.onInput(renderer);
        if(!emulator&&!process.env.MGU_NO_GRAB&&ctx.signals&&ctx.signals.watch){
            ctx.signals.watch('de.bmw.infotainment.controlelements.FrontCCU','1',{
                statusRotaryEncoderState:v=>input(v,true)
            },ctx.log).then(watch=>{
                if(closed)return watch.shutdown();
                subscription=watch;
                if(watch.error)ctx.log.warn('FrontCCU: '+watch.error);
            }).catch(e=>ctx.log.warn('FrontCCU: '+e.message));
        }
        const sync=()=>{
            const display=ctx.display,gpu=display&&display.gpu,on=enabled();
            if(!on)this.reset();
            // Full-screen displays are already grabbed by the kit. Request
            // the controller explicitly on other layouts that advertise it.
            const want=!!(on&&gpu&&gpu.ready&&gpu.native&&gpu.info&&gpu.info.controller&&
                !process.env.MGU_NO_GRAB&&!(display.own&&display.own()));
            if(want!==grabbed&&ctx.controller&&ctx.controller.grab){
                grabbed=want;ctx.controller.grab(want);
            }
        };
        return {sync,close:()=>{
            closed=true;sync();bridge.setControllerHandler(null);
            if(subscription)return subscription.shutdown();
        }};
    }
}
module.exports=BrowserController;
