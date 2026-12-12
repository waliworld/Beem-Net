'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {fit,colors}=require('../src/browser_theme');
const canvas={textWidth:s=>Array.from(s).reduce((w,ch)=>w+(ch==='W'?3:1),0)};

test('Display labels fit wide glyphs, preserve whole characters and keep the edited tail',()=>{
    assert.equal(fit(canvas,'Web',20,5),'Web');
    assert.equal(fit(canvas,'W🌍World',20,7),'W🌍...');
    assert.equal(fit(canvas,'W🌍World',20,7,true),'...orld');
});

test('Native text, secondary labels and focus remain legible on dark surfaces',()=>{
    function luma(hex){
        const [r,g,b]=hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255)
            .map(c=>c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4));
        return 0.2126*r+0.7152*g+0.0722*b;
    }
    for(const fg of ['text','muted','accent','focus'])for(const bg of ['bg','field','panel','selected']){
        assert((luma(colors[fg])+0.05)/(luma(colors[bg])+0.05)>=4.5,fg+' on '+bg);
    }
});
