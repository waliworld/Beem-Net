'use strict';
// Same enum as the pinned SDK kit's car.js; NP does not confirm P.
function powerTrainPark(raw){return raw==='P'||raw===3?'P':null;}

function watchParkSignals(signals,park,log){
    let speed,gear,closed=false,stage=null,selection=null,speedLive=false,gearLive=false;
    const keep=(watch,set)=>watch.then(subscription=>{
        if(closed)return subscription.shutdown();
        set(subscription);
        if(subscription.error)log.warn('park signals: '+subscription.error);
    }).catch(error=>log.warn('park signals: '+error.message));
    function updateGear(){
        // A known non-P reading takes precedence when two fields disagree.
        park.updateGear(stage===false||selection===false?false:stage||selection);
    }
    if(signals&&signals.watch){
        keep(signals.watch('de.bmw.infotainment.vehicle.Vehicle2','1',{
            statusCarSpeed2:value=>{if(!closed)park.updateSpeed(value&&value.speedVehicleCentreOfGravity);}
        },log,{pollMs:1000}),value=>{speed=value;});
        keep(signals.watch('de.bmw.infrastructure.VehicleInformation','1',{
            statusGearboxDrive:value=>{
                if(closed)return;
                const raw=value&&value.statusActualStageDrive;
                stage=raw==='P'||raw===1?'P':['R','N','D',2,3,4].includes(raw)?false:null;
                updateGear();
            },
            DataPowerTrain2:value=>{
                if(closed)return;
                const raw=value&&value.statusGearSelectionDrive;
                selection=powerTrainPark(raw);
                if(!selection&&(['R','N',1,2].includes(raw)||typeof raw==='number'&&raw>=5&&raw<=13||/^_[1-9]$/.test(raw)))selection=false;
                updateGear();
            }
        },log),value=>{gear=value;});
    }
    return {
        check(visible){
            const speedAvailable=!!(speed&&speed.available),gearAvailable=!!(gear&&gear.available);
            if(speedLive&&!speedAvailable)park.updateSpeed(null);
            if(gearLive&&!gearAvailable){stage=selection=null;updateGear();}
            speedLive=speedAvailable;gearLive=gearAvailable;
            return park.setVisible(!closed&&visible&&speedLive&&gearLive);
        },
        close(){
            closed=true;park.unavailable();
            return Promise.all([speed,gear].filter(Boolean).map(watch=>watch.shutdown()));
        }
    };
}

module.exports={powerTrainPark,watchParkSignals};
