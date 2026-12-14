'use strict';
// Root supervisor of the browser backend. It prepares the runtime folders,
// then starts the privilege-dropping backend launcher. Problems are retried
// instead of ending the service, and every state is written to
// /run/mgu-browser/status.json, which the app shows while it cannot reach
// the backend ("Browser-Dienst noch nicht bereit" alone said nothing).
const cp=require('child_process'),fs=require('fs'),setup=require('./setup');
if(process.getuid()!==0)throw Error('Root service launcher required');
let child=null,stopping=false,timer=null,version='';
const activated=process.env.LISTEN_PID===String(process.pid)&&process.env.LISTEN_FDS==='1';
try{version=JSON.parse(fs.readFileSync(__dirname+'/../build-provenance.json','utf8')).version||'';}catch(e){/* development tree */}
const startup=require('./startup_status').open(version);
function status(state,extra){
    try{startup.write(state,extra);}catch(e){console.error('Browser startup status unavailable');}
    console.log('Browser backend: '+state);
}
function start(){
    if(stopping)return;
    status('preparing');
    let identity;
    try{identity=setup.prepare();}
    catch(e){status('setup_failed');console.error(e.message);timer=setTimeout(start,15000);return;}
    if(!identity.ready){
        status('waiting_for_app');
        // An install can precede app registration. The socket will wake us
        // when the new frontend opens, even if registration takes minutes.
        if(activated&&process.uptime()>=30){process.exit(0);return;}
        timer=setTimeout(start,5000);return;
    }
    // Leftovers of the private 0.9.x installation (old engine folder).
    try{const r=require('./legacy_cleanup').cleanup();if(r.removed)console.log('Removed the unused 0.9.x Chromium engine folder');}
    catch(e){console.error('Legacy cleanup skipped: '+e.message);}
    const args=['--uid',String(identity.serviceUid),'--app-uid',String(identity.appUid)];
    if(identity.audio)args.push('--audio-gid',String(identity.audio.gid));
    status('starting',{appUid:identity.appUid});
    const started=Date.now();
    // Reserve child fd 3 for readiness. Pass systemd's listener as fd 4
    // through the privilege drop, without inheriting it into Chromium.
    const env=Object.assign({},process.env,{MGU_BROWSER_ENGINE_ROOT:identity.engineRoot,MGU_BROWSER_STATUS_FD:'3'});
    const stdio=['inherit','inherit','inherit','pipe'];
    delete env.LISTEN_PID;delete env.LISTEN_FDS;delete env.LISTEN_FDNAMES;delete env.MGU_BROWSER_LISTEN_FD;
    if(activated){stdio.push(3);env.MGU_BROWSER_LISTEN_FD='4';}
    try{child=cp.spawn('/var/opt/mgu-browser/current/backend-launch',args,{stdio,env});}
    catch(e){status('backend_launch_failed');console.error(e.message);process.exit(1);return;}
    let ready='',finished=false;
    child.stdio[3].on('data',data=>{
        if(finished||stopping)return;
        ready+=data.toString('ascii');
        if(ready.length>64){finished=true;return;}
        if(ready.indexOf('\n')<0)return;
        finished=true;
        if(ready==='MGU_BROWSER_BACKEND_READY\n')status('running',{appUid:identity.appUid});
    });
    child.stdio[3].on('error',()=>{});
    // The supervising Node process does not retain root privileges either.
    process.setgroups([identity.appUid]);process.setgid(identity.serviceUid);process.setuid(identity.serviceUid);
    child.on('error',e=>{finished=true;status('backend_launch_failed');console.error(e.message);process.exit(1);});
    child.on('exit',(code,signal)=>{
        finished=true;
        if(stopping||activated&&code===0&&!signal){status('stopped');process.exit(0);return;}
        status('backend_exited',{code,signal,afterSeconds:Math.round((Date.now()-started)/1000)});
        process.exit(signal?1:code||1);
    });
}
for(const sig of ['SIGTERM','SIGINT'])process.on(sig,()=>{stopping=true;clearTimeout(timer);status('stopped');if(child)child.kill(sig);else process.exit(0);});
process.on('exit',()=>startup.close());
start();
