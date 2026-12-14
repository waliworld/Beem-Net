'use strict';
// Finds the changed row band between the frame the frontend already has and a
// newly decoded one. Static pages, blinking cursors and small animations then
// cost a few KiB instead of a full 1280x384 RGBA frame (about 2 MiB) per update.
// JPEG blocks are coded independently, so unchanged areas decode to identical
// bytes and a plain row comparison (memcmp) is exact.
class FrameDelta {
    constructor(){this.reset();}
    reset(){this.sent=null;}
    // Returns null when nothing changed, otherwise {y, rows, full}.
    diff(frame){
        if(frame===this.sent)return null;
        const prev=this.sent,width=frame.width,height=frame.height,stride=width*4,a=frame.rgba;
        if(!prev||prev.width!==width||prev.height!==height)return {y:0,rows:height,full:true};
        const b=prev.rgba;
        let top=0;
        // Skip matching regions in blocks. A cursor on a tall static page
        // otherwise needs hundreds of JavaScript-to-native row comparisons.
        const block=32;
        // Motion across both edges already proves that the whole band is due.
        const last=(height-1)*stride,end=height*stride;
        if(a.compare(b,0,stride,0,stride)!==0&&a.compare(b,last,end,last,end)!==0)return {y:0,rows:height,full:true};
        while(top+block<=height&&a.compare(b,top*stride,(top+block)*stride,top*stride,(top+block)*stride)===0)top+=block;
        while(top<height&&a.compare(b,top*stride,(top+1)*stride,top*stride,(top+1)*stride)===0)top++;
        if(top===height)return null;
        let bottom=height;
        while(bottom-block>top&&a.compare(b,(bottom-block)*stride,bottom*stride,(bottom-block)*stride,bottom*stride)===0)bottom-=block;
        while(bottom>top&&a.compare(b,(bottom-1)*stride,bottom*stride,(bottom-1)*stride,bottom*stride)===0)bottom--;
        return {y:top,rows:bottom-top,full:top===0&&bottom===height};
    }
    // Only a frame that was really written becomes the new reference, so a
    // frame dropped for backpressure never leaves the frontend behind.
    commit(frame){this.sent=frame;}
}
FrameDelta.HEADER=20;
FrameDelta.RECT_HEADER=28;
const RECT_FLAG=0x80000000;

// Most fullscreen videos have side bars on the wide head unit. Verify both
// margins against the delivered frame before omitting them. A few probes
// reject normal scrolling and edge-to-edge motion before a full margin scan.
function narrow(frame,previous,band){
    if(!previous||frame.width<640||band.rows<64||
        frame.width!==previous.width||frame.height!==previous.height)return band;
    const margin=Math.floor(frame.width/64)*8;
    const stride=frame.width*4,bytes=margin*4,end=band.y+band.rows;
    const current=frame.rgba,old=previous.rgba;
    // Try the actual 16:9 picture bounds first on wide displays. Round out
    // to JPEG blocks. Verify both borders in one comparison per row boundary
    // (right edge of one row and left edge of the next are contiguous).
    function both(pixels){
        const size=pixels*4,top=band.y*stride,bottom=end*stride;
        const same=(start,stop)=>current.compare(old,start,stop,start,stop)===0;
        if(!same(top,top+size)||!same(bottom-size,bottom))return false;
        const middle=(band.y+Math.floor(band.rows/2))*stride;
        if(!same(middle-size,middle+size))return false;
        for(let row=top+stride;row<bottom;row+=stride){
            if(row!==middle&&!same(row-size,row+size))return false;
        }
        return true;
    }
    // JPEG chroma interpolation can also touch a pixel outside the block.
    // Leave one aligned group of four pixels on either side.
    const wide=Math.floor((frame.width-frame.height*16/9)/32)*16-4;
    if(wide>margin&&both(wide))return {x:wide,y:band.y,w:frame.width-2*wide,rows:band.rows};
    if(both(margin))return {x:margin,y:band.y,w:frame.width-2*margin,rows:band.rows};
    const unchanged=column=>{
        function matches(row){
            const start=row*stride+column;
            return current.compare(old,start,start+bytes,start,start+bytes)===0;
        }
        if(!matches(band.y)||!matches(end-1)||!matches(band.y+Math.floor(band.rows/2)))return false;
        for(let row=band.y+1;row<end-1;row++)if(!matches(row))return false;
        return true;
    };
    const left=unchanged(0)?margin:0,right=unchanged(stride-bytes)?margin:0;
    return left||right?{x:left,y:band.y,w:frame.width-left-right,rows:band.rows}:band;
}
// Wire format of a type-2 message: u32 generation, width, height, y, rows,
// followed by rows*width*4 RGBA bytes. With rectangular updates negotiated,
// the high bit of y indicates two more u32 fields (x and rectangle width).
// The payload then contains only those columns in each row.
FrameDelta.header=(generation,frame,band)=>{
    const rectangle=band.w!==undefined;
    const h=Buffer.alloc(rectangle?FrameDelta.RECT_HEADER:FrameDelta.HEADER);
    h.writeUInt32LE(generation>>>0,0);h.writeUInt32LE(frame.width,4);h.writeUInt32LE(frame.height,8);h.writeUInt32LE(band.y+(rectangle?RECT_FLAG:0),12);h.writeUInt32LE(band.rows,16);
    if(rectangle){h.writeUInt32LE(band.x,20);h.writeUInt32LE(band.w,24);}
    return h;
};
FrameDelta.band=(frame,band)=>{
    const stride=frame.width*4;
    if(band.w===undefined||band.w===frame.width)return frame.rgba.slice(band.y*stride,(band.y+band.rows)*stride);
    const rowBytes=band.w*4,pixels=Buffer.allocUnsafe(rowBytes*band.rows);
    let source=band.y*stride+band.x*4;
    for(let row=0;row<band.rows;row++,source+=stride)frame.rgba.copy(pixels,row*rowBytes,source,source+rowBytes);
    return pixels;
};
module.exports=FrameDelta;
// Sends decoded frames to the frontend channel: only the changed band, never
// a frame for an unchanged picture, and a full frame after any reset
// (new connection, new foreground generation, keyframe request).
FrameDelta.sender=function(options){
    const delta=new FrameDelta();let channel=null,generation=null;
    // A pending pixel write can already be several megabytes. Keep only
    // one queued write by default so control replies can pass when it drains.
    const maxPending=options.maxPending===undefined?0:options.maxPending;
    // Let the decoder wait before allocating an RGBA frame when the frontend
    // socket is already backed up. send() rechecks this after decoding too.
    const canSend=owner=>!!owner&&options.allowed()&&owner.pending()<=maxPending;
    return {
        reset(){delta.reset();},
        canSend(){return canSend(options.owner());},
        send(frame){
            const owner=options.owner();if(!canSend(owner))return false;
            const gen=options.generation()>>>0;
            if(owner!==channel||gen!==generation){channel=owner;generation=gen;delta.reset();}
            // A 0.12 frontend does not announce protocol 2 and gets the old
            // full-frame format, so updating runtime and app in either order
            // never shows a black page.
            if(owner.frameProtocol!==2){
                const h=Buffer.alloc(12);h.writeUInt32LE(gen,0);h.writeUInt32LE(frame.width,4);h.writeUInt32LE(frame.height,8);
                owner.sendParts(2,[h,frame.rgba]);return true;
            }
            let band=delta.diff(frame);if(!band)return false;
            if(owner.frameRects)band=narrow(frame,delta.sent,band);
            owner.sendParts(2,[FrameDelta.header(gen,frame,band),FrameDelta.band(frame,band)]);delta.commit(frame);return true;
        }
    };
};
