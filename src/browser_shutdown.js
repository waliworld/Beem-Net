'use strict';
// Shared by the pinned MIT app-kit hook and the Browser frontend. MainApp's
// requested exit keeps its original 200 ms grace, with bounded async cleanup.
const tasks=[];
let completion=null,started=false;
function register(task){
    if(typeof task!=='function')throw new TypeError('Shutdown cleanup must be a function');
    if(started)throw new Error('Shutdown already requested');
    tasks.push(task);
}
function run(exit){
    if(completion)return completion;
    if(typeof exit!=='function')throw new TypeError('Shutdown exit must be a function');
    started=true;
    completion=new Promise((resolve,reject)=>{
        let finished=false,grace=false,clean=false;
        const finish=()=>{
            if(finished)return;finished=true;clearTimeout(minimum);clearTimeout(deadline);
            try{exit();resolve();}catch(error){reject(error);}
        };
        const minimum=setTimeout(()=>{grace=true;if(clean)finish();},200);
        const deadline=setTimeout(finish,1500);
        Promise.all(tasks.map(task=>Promise.resolve().then(task).catch(()=>{}))).then(()=>{clean=true;if(grace)finish();});
    });
    return completion;
}
// The pinned kit watches Stop all by scanning /tmp every 200 ms. Its
// close() keeps the listeners. Reuse them and read any changes synchronously
// before resuming, without registering another listener on every open.
function stopAllWatch(panic,interval){
    return active=>{
        if(!active){panic.close();return;}
        if(panic.timer)return;
        panic.poll();
        panic.timer=setInterval(()=>panic.poll(),interval);
        if(panic.timer.unref)panic.timer.unref();
    };
}
module.exports={register,run,stopAllWatch};
