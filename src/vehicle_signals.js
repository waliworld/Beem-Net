'use strict';
// These are three distinct enums in the BMW kit. For example 1 is Park
// for the selector stage, Neutral for the powertrain and Reverse for gear.
function stageOf(raw){
    if(['P','R','N','D'].includes(raw))return raw;
    if(typeof raw==='string'&&/^[1-4]$/.test(raw))raw=Number(raw);
    return Number.isInteger(raw)&&raw>=1&&raw<=4?['P','R','N','D'][raw-1]:null;
}
function selectionOf(raw){
    if(['P','N','R','D','NP'].includes(raw))return raw;
    if(typeof raw==='string'&&/^_[1-9]$/.test(raw))return 'D';
    if(!Number.isInteger(raw))return null;
    if(raw>=1&&raw<=4)return ['N','R','P','NP'][raw-1];
    return raw>=5&&raw<=13?'D':null;
}
function engagedOf(raw){
    if(raw==='R'||raw===1)return 'R';
    if(raw==='N_OR_P'||raw===2)return 'NP';
    if((typeof raw==='string'&&/^G([1-9]|10)$/.test(raw))||(Number.isInteger(raw)&&raw>=3&&raw<=12))return 'D';
    return null;
}
function powerTrainPark(raw){return selectionOf(raw)==='P'?'P':null;}
function sample(raw,decode,previous){
    if(raw===undefined)return null;
    // Never retain arbitrary signal payloads in the display diagnostics.
    const value=Number.isSafeInteger(raw)||typeof raw==='string'&&/^[A-Za-z0-9_]{1,16}$/.test(raw)?String(raw):'?';
    const decoded=decode(raw);
    return previous&&previous.raw===value&&previous.decoded===decoded?previous:{raw:value,decoded};
}

function watchParkSignals(signals,park,log){
    let speed,gear,closed=false,stage=null,selection=null,engaged=null,speedLive=false,gearLive=false;
    let conflict=false,uncertain=false,gearReported=false;
    const keep=(watch,set)=>watch.then(subscription=>{
        if(closed)return subscription.shutdown();
        set(subscription);
        if(subscription.error)log.warn('park signals: '+subscription.error);
    }).catch(error=>log.warn('park signals: '+error.message));
    function updateGear(){
        const fields=[stage,selection,engaged].filter(Boolean);
        const parked=fields.some(field=>field.decoded==='P');
        const other=fields.some(field=>['D','R','N'].includes(field.decoded));
        conflict=parked&&other;
        // An invalid or incomplete event must not turn a known gear into
        // the development fallback for cars that never send either event.
        uncertain=gearReported&&!parked&&!other;
        park.updateGear(other?false:parked?'P':null);
    }
    if(signals&&signals.watch){
        keep(signals.watch('de.bmw.infotainment.vehicle.Vehicle2','1',{
            statusCarSpeed2:value=>{if(!closed)park.updateSpeed(value&&value.speedVehicleCentreOfGravity);}
        },log,{pollMs:1000}),value=>{speed=value;});
        keep(signals.watch('de.bmw.infrastructure.VehicleInformation','1',{
            statusGearboxDrive:value=>{
                if(closed)return;
                const next=sample(value&&value.statusActualStageDrive,stageOf,stage);
                const actual=sample(value&&value.statusActualGearDrive,engagedOf,engaged);
                if(gearReported&&stage===next&&engaged===actual)return;
                gearReported=true;stage=next;engaged=actual;updateGear();
            },
            DataPowerTrain2:value=>{
                if(closed)return;
                const next=sample(value&&value.statusGearSelectionDrive,selectionOf,selection);
                if(gearReported&&selection===next)return;
                gearReported=true;selection=next;updateGear();
            }
        },log),value=>{gear=value;});
    }
    return {
        check(visible){
            const speedAvailable=!!(speed&&speed.available),gearAvailable=!!(gear&&gear.available);
            if(speedLive&&!speedAvailable)park.updateSpeed(null);
            if(gearLive&&!gearAvailable){stage=selection=engaged=null;updateGear();}
            speedLive=speedAvailable;gearLive=gearAvailable;
            const state=park.setVisible(!closed&&visible&&speedLive&&gearLive);
            state.conflict=conflict;
            state.uncertain=uncertain;
            state.signalsLive=!closed&&speedLive&&gearLive;
            return state;
        },
        diagnostics(){
            return {stage,selection,engaged,speedLive,gearLive};
        },
        close(){
            closed=true;park.unavailable();
            return Promise.all([speed,gear].filter(Boolean).map(watch=>watch.shutdown()));
        }
    };
}

module.exports={powerTrainPark,watchParkSignals};
