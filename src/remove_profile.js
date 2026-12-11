'use strict';
const fs=require('fs'),path=require('path');
// Node 8 has no recursive rm. Never follow links when clearing our temporary
// profile, and accept only the direct session directory we created ourselves.
function removeProfile(profile,root,prefix='session-'){
    if(!profile||path.dirname(profile)!==root||!path.basename(profile).startsWith(prefix))return;
    function remove(p){const stat=fs.lstatSync(p);if(stat.isDirectory()&&!stat.isSymbolicLink()){fs.readdirSync(p).forEach(n=>remove(path.join(p,n)));fs.rmdirSync(p);}else fs.unlinkSync(p);}
    try{remove(profile);}catch(e){if(e.code!=='ENOENT')throw e;}
}
module.exports=removeProfile;
