'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const DisplayAdmin=require('../src/display_admin');
const ParkGate=require('../src/park_gate');
const {watchParkSignals}=require('../src/vehicle_signals');

function pin(admin,code='2463'){
    for(const digit of code)admin.digit(digit);
    return admin.unlock();
}
async function vehicle(){
    let now=0;
    const sources=[],clock=()=>now,admin=new DisplayAdmin(clock);
    const signals={watch:async(iface,instance,handlers)=>{
        const source={available:true,handlers,shutdown:async()=>{}};
        sources.push(source);return source;
    }};
    const parking=watchParkSignals(signals,new ParkGate(clock),{warn:assert.fail});
    await Promise.resolve();
    const [speed,gear]=sources;
    const check=()=>{
        const s=parking.check(true);admin.sync(s);return s;
    };
    const sample=value=>speed.handlers.statusCarSpeed2({speedVehicleCentreOfGravity:value});
    check();
    return {admin,check,parking,speed,gear,sample,tick:ms=>{now+=ms;},
        stage:(stage,actual)=>gear.handlers.statusGearboxDrive({statusActualStageDrive:stage,statusActualGearDrive:actual}),
        selection:selection=>gear.handlers.DataPowerTrain2({statusGearSelectionDrive:selection}),
        stopped(){
            sample(0);
            for(let i=0;i<5;i++){now+=1000;sample(0);}
            return check();
        }};
}
test('Admin PIN is local, rate-limited, and clears on lock and expiry',async()=>{
    const v=await vehicle(),admin=v.admin;
    const state=v.stopped();
    assert(!admin.toggle('cluster',state));
    admin.digit('2463');assert.equal(admin.digits,'');
    for(let i=0;i<3;i++){assert(!pin(admin,'0000'));admin.lock();}
    assert.equal(admin.retry(),30);assert(!pin(admin));
    v.tick(30000);assert(pin(admin));assert(!admin.digits);
    const fresh=v.stopped();
    assert(admin.toggle('cluster',fresh));assert(admin.cluster&&!admin.passenger);
    assert(admin.toggle('passenger',fresh));assert(!admin.toggle('until',fresh));
    v.tick(295000);admin.sync(fresh);
    assert(!admin.until&&!admin.cluster&&!admin.passenger);
    assert(pin(admin));admin.lock();assert(!admin.until);
});
test('Unlock resumes just the requested stationary test, once, with live eligibility',async()=>{
    for(const name of ['cluster','passenger']){
        const v=await vehicle(),a=v.admin;
        assert(!a.requestTest(name,v.check()));
        const state=v.stopped();
        assert(!a.requestTest('until',state));
        assert(a.requestTest(name,state));
        for(const digit of '1111')a.digit(digit);
        assert(!a.unlock(state));
        assert(!a.cluster&&!a.passenger&&!a.until);
        for(const digit of '2463')a.digit(digit);
        assert(a.unlock(state));
        assert.equal(a.cluster,name==='cluster');
        assert.equal(a.passenger,name==='passenger');
        assert.equal(a.pending,null);
        assert(!a.requestTest(name,state));
        a.lock();assert(pin(a));assert(!a.cluster&&!a.passenger);
    }
});
test('Pending admin tests cannot survive cancellation, cooldown, a shift or stale readings',async()=>{
    const v=await vehicle(),a=v.admin;
    const type=()=>{for(const digit of '2463')a.digit(digit);};
    for(const cancel of [()=>a.clear(),()=>a.lock(),()=>{v.tick(1501);v.check();},()=>{v.selection('D');v.check();v.selection('P');}]){
        assert(a.requestTest('cluster',v.stopped()));type();cancel();
        assert(!a.pending&&!a.digits&&!a.unlock(v.stopped()));
    }
    const state=v.stopped();
    assert(a.requestTest('passenger',state));type();
    assert(!a.unlock(Object.assign({},state,{signalsLive:false})));
    assert(!a.until&&!a.pending&&!a.passenger);
    assert(a.requestTest('passenger',state));
    for(let i=0;i<3;i++){
        for(const digit of '0000')a.digit(digit);
        assert(!a.unlock(state));
    }
    assert(!a.pending&&!a.requestTest('cluster',state));
    v.tick(30000);assert(pin(a));assert(!a.passenger);
});
test('A stationary test needs repeated zeros across five seconds and never grants normal Park',async()=>{
    const v=await vehicle(),admin=v.admin;
    assert(pin(admin));v.sample(0);v.tick(5000);v.sample(0);
    assert(!admin.toggle('cluster',v.check()),'one late reading cannot bridge a stale interval');
    const ready=v.stopped();
    assert(!ready.allowed&&!ready.centerAllowed);
    assert(admin.toggle('passenger',ready));assert(!admin.cluster);
    assert(!v.check().centerAllowed);
    v.tick(1501);v.check();assert(!admin.until&&!admin.passenger);
    v.stopped();assert(!admin.passenger,'cannot rearm after the speed signal resumes');
});
test('Motion, invalid speed, an unavailable provider or a non-Park reading revokes both tests',async()=>{
    for(const fail of [v=>v.sample(1),v=>v.sample(65535),v=>v.sample(-1),v=>v.sample(null),
        v=>{v.gear.available=false;},v=>{v.speed.available=false;},v=>v.stage('R'),v=>v.stage(3),
        v=>v.selection('N'),v=>v.selection('D'),v=>v.selection('_5'),v=>v.stage('P','G1'),
        v=>v.selection('NP'),v=>v.selection(255),v=>v.stage(undefined),v=>v.selection(undefined)]){
        const v=await vehicle(),admin=v.admin;
        assert(pin(admin));const ready=v.stopped();
        assert(admin.toggle('cluster',ready));assert(admin.toggle('passenger',ready));
        fail(v);v.check();assert(!admin.until&&!admin.cluster&&!admin.passenger,String(fail));
    }
});
test('Stage, selected gear and engaged gear have distinct mappings and a conflict always blocks',async()=>{
    const v=await vehicle();
    v.stage(1,2);assert(v.stopped().allowed);
    v.selection(1);let s=v.check();
    assert(s.conflict&&!s.allowed&&!s.centerAllowed);
    const d=v.parking.diagnostics();
    assert.deepEqual([d.stage.decoded,d.selection.decoded,d.engaged.decoded],['P','N','NP']);
    v.selection(3);assert(v.stopped().allowed);
    v.stage(3);assert(v.check().conflict);
    v.stage(undefined,1);assert(v.check().conflict);
    v.stage('1','N_OR_P');assert(v.stopped().allowed);
    v.stage(undefined,'N_OR_P');v.selection(4);s=v.stopped();
    assert(s.uncertain&&!s.allowed&&!v.admin.eligible(s));
    v.selection('P');assert(v.stopped().allowed);
    v.selection('P');v.sample(1);assert(!v.check().allowed);
});
