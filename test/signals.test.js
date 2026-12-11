const test=require('node:test'),assert=require('node:assert/strict');
const {powerTrainPark,watchParkSignals}=require('../src/vehicle_signals');
const ParkGate=require('../src/park_gate');
test('DataPowerTrain2 bestätigt nur eindeutig P; NP und ungültige Werte löschen die Freigabe',()=>{
    assert.equal(powerTrainPark('P'),'P');assert.equal(powerTrainPark(3),'P');
    ['NP',4,'N',1,'R',2,'_1',5,'_9',13,0,255,null,undefined,'3'].forEach(v=>assert.equal(powerTrainPark(v),null));
});

test('Picture permission requires a fresh zero speed and positive Park evidence',async()=>{
    let now=0;
    const sources=[];
    const signals={watch:async(iface,instance,handlers)=>{
        const source={iface,handlers,available:true,shutdown:async()=>{source.closed=true;}};
        sources.push(source);return source;
    }};
    const parking=watchParkSignals(signals,new ParkGate(()=>now,{settleMs:100,maxAgeMs:500}),{warn:assert.fail});
    await Promise.resolve();
    const [speed,gear]=sources;
    const atSpeed=value=>speed.handlers.statusCarSpeed2({speedVehicleCentreOfGravity:value});
    const select=value=>gear.handlers.DataPowerTrain2({statusGearSelectionDrive:value});
    const stage=value=>gear.handlers.statusGearboxDrive({statusActualStageDrive:value});
    assert.equal(parking.check(true).allowed,false);
    atSpeed(0);select('NP');now=100;
    assert.equal(parking.check(true).allowed,false,'ambiguous N or P cannot show the picture');
    select(3);now=200;
    assert.equal(parking.check(true).allowed,true);
    stage('D');
    assert.equal(parking.check(true).allowed,false,'a conflicting drive reading hides the picture');
    stage('P');now=300;
    assert.equal(parking.check(true).allowed,true);
    atSpeed(64);
    assert.equal(parking.check(true).allowed,false,'motion hides the picture');
    atSpeed(0);now=400;
    assert.equal(parking.check(true).allowed,true);
    gear.available=false;
    assert.equal(parking.check(true).allowed,false);
    gear.available=true;now=500;
    assert.equal(parking.check(true).allowed,false,'provider recovery cannot reuse stale Park');
    select('P');now=600;
    assert.equal(parking.check(true).allowed,true);
    now=1000;
    assert.equal(parking.check(true).allowed,false,'stale speed hides the picture');
    await parking.close();
    assert(sources.every(source=>source.closed));
});
