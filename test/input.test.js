'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Controller=require('../src/browser_controller'),{convert}=require('../src/native_image_bridge');
test('iDrive: Drehen, Drücken und Neigen liefern Browser-Aktionen ohne Doppelbetätigung',()=>{
    const events=[],a={};['toolbar','keyboard','scroll','press','focus'].forEach(k=>a[k]=v=>events.push([k,v]));
    const c=new Controller(a),v=(k,pb,df)=>({frontRotaryEncoderOperation:k,frontRotaryEncoderPushButton:pb,frontRotaryEncoderDeflection:df});
    c.feed(v(10,0,0));c.feed(v(12,0,0));c.feed(v(12,1,0));c.feed(v(12,1,0));c.feed(v(12,0,10));c.feed(v(12,0,0));c.feed(v(12,0,4));c.feed(v(12,0,0));c.feed(v(12,0,7));
    assert.deepEqual(events,[['focus',2],['press',undefined],['toolbar',undefined],['keyboard',undefined],['scroll',220]]);
});
test('Native Bildadaption erhält andere Zeichenoperationen und übersetzt die Pixel-Reihenfolge',()=>{
    const words=new Uint32Array(15),f=new Float32Array(words.buffer);words.set([1,0,18,700,4]);f.set([12,104,1576,420],5);words[9]=2;f.set([0,0,1,1],10);words[14]=0xffffffff;
    const converted=convert(words),out=new Float32Array(converted.buffer);
    assert.deepEqual([...words.slice(0,2)],[1,0]);assert.deepEqual([...converted.slice(0,2)],[1,0]);
    assert.deepEqual([...out.slice(3,7)],[12,104,1576,420]);assert.equal(converted[7],0);assert.equal(converted[8],700);assert.deepEqual([...converted.slice(9)],[...words.slice(9)]);
    assert.throws(()=>convert(new Uint32Array([18,700])),/Invalid/);
});

test('BMW signal fallback accepts SDK names, wraps, suppresses renderer duplicates and releases on blur',async()=>{
    const events=[],grabs=[];
    let signal,native,active=true,closed=false;
    const controller=new Controller({
        focus:d=>events.push(d),press:()=>events.push('press'),scroll:d=>events.push('scroll '+d),
        keyboard:()=>events.push('right'),toolbar:()=>events.push('left')
    });
    const ctx={
        controller:{onInput(fn){native=fn;},grab:on=>grabs.push(on)},
        display:{gpu:{ready:true,native:true,info:{controller:true}},own:()=>false},
        signals:{watch:async(iface,instance,handlers)=>{
            assert.equal(iface,'de.bmw.infotainment.controlelements.FrontCCU');assert.equal(instance,'1');
            signal=handlers.statusRotaryEncoderState;
            return {shutdown(){closed=true;}};
        }},log:{warn:assert.fail}
    };
    const binding=controller.connect(ctx,{setControllerHandler(){}},()=>active,false);
    const event=(k,pb='DREHGEBER_NICHT_GEDRUECKT',df='NICHT_GEDRUECKT')=>({
        frontRotaryEncoderOperation:k,frontRotaryEncoderPushButton:pb,frontRotaryEncoderDeflection:df
    });
    binding.sync();await Promise.resolve();
    signal(event(65534,'DREHGEBER_KURZ_GEDRUECKT'));
    signal(event(65534));signal(event(0));signal(event(0,'DREHGEBER_KURZ_GEDRUECKT'));
    signal(event(0,'DREHGEBER_LANG_GEDRUECKT'));signal(event(0,0,'WEST_KURZ_GEDRUECKT'));
    signal(event(0,0,'WEST_LANG_GEDRUECKT'));signal(event(0,0,'SUED_KURZ_GEDRUECKT'));
    native(event(1,0,0));signal(event(0));signal(event(1,1,0));
    native(event(1,1,0));native(event(1,2,0));
    assert.deepEqual(events,[2,'press','left','scroll 220',1,'press']);
    active=false;binding.sync();native(event(10,1,0));signal(event(20));active=true;binding.sync();
    native(event(30,0,0));native(event(48,0,0));
    assert.deepEqual(events,[2,'press','left','scroll 220',1,'press',16,2]);
    ctx.display.blocked=true;binding.sync();signal(event(49));native(event(50,1,0));
    await binding.close();assert(closed);assert.deepEqual(grabs,[true,false,true,false]);
    assert.equal(events.length,8);
});
