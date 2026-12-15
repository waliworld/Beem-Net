'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const mapLinks=require('../src/map_links'),qr=require('../src/qr_code');
test('No map target until a region is selected, and input cannot inject link parameters',()=>{
    for(const area of ['',null,'   ','91, 90','40, 200','a'.repeat(121),'\ud800'])assert.equal(mapLinks(area,'Berlin'),null);
    const links=mapLinks('São Paulo, Brasil','Av. A & B#5?x=y');
    const w=new URL(links.waze),g=new URL(links.google);
    assert.equal(w.origin,'https://www.waze.com');
    assert.equal(w.searchParams.get('q'),'Av. A & B#5?x=y, São Paulo, Brasil');
    assert.equal(w.searchParams.get('navigate'),'yes');
    assert.equal(g.searchParams.get('destination'),w.searchParams.get('q'));
    assert.equal(g.searchParams.get('dir_action'),'navigate');
    assert(!links.wazeMap.includes('Av.'));
    for(const link of [links.google,links.waze])assert(qr.encode(link).size>0);
});
test('Selected coordinates scope both traffic views and the phone route',()=>{
    const links=mapLinks('-33.861, 151.203','');
    assert.equal(new URL(links.waze).searchParams.get('ll'),'-33.861,151.203');
    assert.equal(new URL(links.googleMap).searchParams.get('layer'),'traffic');
    assert.equal(new URL(links.googleMap).searchParams.get('center'),'-33.861,151.203');
    assert.equal(new URL(links.wazeMap).searchParams.get('lat'),'-33.861');
});
