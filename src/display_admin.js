'use strict';

// A local development PIN, shared with the desktop simulator. Nothing in
// this object is serialized, sent to the browser or exposed to the remote.
const SESSION_MS=5*60*1000, RETRY_MS=30000;
class DisplayAdmin {
    constructor(clock){
        this.clock=clock||(()=>process.uptime()*1000);
        this.failures=0;this.retryAt=0;this.lock();
    }
    clear(){this.digits='';this.wrong=false;this.pending=null;}
    lock(){
        this.clear();this.until=0;this.cluster=false;this.passenger=false;
    }
    remaining(){return Math.max(0,Math.ceil((this.until-this.clock())/1000));}
    retry(){return Math.max(0,Math.ceil((this.retryAt-this.clock())/1000));}
    digit(value){
        if(this.retry()||this.until||this.digits.length>=4||typeof value!=='string'||!/^\d$/.test(value))return;
        this.wrong=false;this.digits+=value;
    }
    erase(){this.wrong=false;this.digits=this.digits.slice(0,-1);}
    // Remember only an explicit local request to start one stationary test.
    // An ordinary settings unlock has no implied action.
    requestTest(name,s){
        if(this.until||this.retry()||!this.eligible(s)||(name!=='cluster'&&name!=='passenger'))return false;
        this.clear();
        this.pending=name;
        return true;
    }
    unlock(s){
        if(this.retry()||this.until||this.digits.length!==4)return false;
        const pending=this.pending;
        if(pending&&(!s||!this.eligible(s))){this.clear();return false;}
        const ok=this.digits==='2463';
        this.digits='';
        if(!ok){
            this.wrong=true;
            if(++this.failures>=3){this.retryAt=this.clock()+RETRY_MS;this.failures=0;this.pending=null;}
            return false;
        }
        this.clear();
        this.failures=0;this.until=this.clock()+SESSION_MS;
        if(pending)this[pending]=true;
        return true;
    }
    eligible(s){
        return s.signalsLive===true&&s.stationary===true&&s.speed===0&&s.gear!==false&&!s.conflict&&!s.uncertain;
    }
    sync(s){
        if(this.pending&&!this.eligible(s))this.clear();
        if(!this.until)return;
        if(this.clock()>=this.until||((this.cluster||this.passenger)&&!this.eligible(s)))this.lock();
    }
    toggle(name,s){
        this.sync(s);
        if(!this.until||!this.eligible(s)||(name!=='cluster'&&name!=='passenger'))return false;
        this[name]=!this[name];return true;
    }
}
module.exports=DisplayAdmin;
