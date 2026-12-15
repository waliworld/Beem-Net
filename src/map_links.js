'use strict';
// Shared by the head unit and the self-contained phone page. Pure link
// construction, no geocoding, provider request or background location watch.
function mapLinks(area,destination){
    const clean=v=>typeof v==='string'?v.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').trim():'';
    const region=clean(area),place=clean(destination);
    if(!region||region.length>120||place.length>200)return null;
    const coord=/^([+-]?\d{1,3}(?:\.\d+)?)\s*,\s*([+-]?\d{1,3}(?:\.\d+)?)$/.exec(region);
    if(coord&&(Math.abs(+coord[1])>90||Math.abs(+coord[2])>180))return null;
    const point=coord?(+coord[1])+','+(+coord[2]):'';
    try{
        const center=encodeURIComponent(coord?point:region);
        const target=encodeURIComponent(place?(coord?place:place+', '+region):coord?point:region);
        const waze='https://www.waze.com/ul?';
        const google='https://www.google.com/maps/';
        return {
            wazeMap:coord?'https://embed.waze.com/iframe?zoom=13&lat='+(+coord[1])+'&lon='+(+coord[2]):'https://www.waze.com/live-map/directions?q='+center,
            googleMap:coord?google+'@?api=1&map_action=map&layer=traffic&zoom=13&center='+center:google+'search/?api=1&query='+center,
            waze:waze+(coord?'ll='+center+(place?'&q='+target:''):'q='+target)+'&navigate=yes',
            google:google+'dir/?api=1&travelmode=driving&dir_action=navigate&destination='+target
        };
    }catch(ignore){return null;}
}
module.exports=mapLinks;
