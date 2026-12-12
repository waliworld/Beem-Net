'use strict';
// Native surfaces share the same graphite palette. Warm edges mark selection,
// while a separate, brighter outline follows the physical controller.
const colors={
    bg:'#050608',bar:'#0b0d10',panel:'#101318',field:'#1d2228',line:'#30353b',
    text:'#f5f6f8',muted:'#adb6c1',disabled:'#76808b',accent:'#ff7956',
    focus:'#ff9765',selected:'#41201c',primary:'#9e3021',success:'#7be0b5',warning:'#ffbc8e'
};
const surfaces={
    tile:[[0,'#21262c'],[0.48,'#161a20'],[1,'#101318']],
    selected:[[0,'#572721'],[1,'#291512']],
    key:[[0,'#262b32'],[1,'#181c21']],
    primary:[[0,'#ac3829'],[1,'#81251a']]
};
// Use the actual renderer font metrics, including variable-width glyphs.
// Truncate only at Unicode code point boundaries. During editing keep the tail.
function fit(c,value,size,width,tail){
    const s=String(value||''),opts={literal:true};
    if(!c.textWidth||c.textWidth(s,size,opts)<=width)return s;
    const chars=Array.from(s);
    const part=n=>tail?'...'+chars.slice(chars.length-n).join(''):chars.slice(0,n).join('')+'...';
    let lo=0,hi=chars.length;
    while(lo<hi){
        const n=Math.ceil((lo+hi)/2);
        if(c.textWidth(part(n),size,opts)<=width)lo=n;
        else hi=n-1;
    }
    return part(lo);
}
module.exports={colors,surfaces,fit};
