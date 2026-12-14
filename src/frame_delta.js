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

// Bound the changed columns as well as the rows. A caret or a small
// animation should not upload a full-width strip on every paint. Find
// the outermost differences in four-pixel groups using native memcmp.
function narrow(frame,previous,band){
    if(!previous||frame.width<64||frame.width!==previous.width||frame.height!==previous.height)return band;
    const stride=frame.width*4,top=band.y*stride,end=top+band.rows*stride;
    const current=frame.rgba,old=previous.rgba;
    const same=(start,stop)=>current.compare(old,start,stop,start,stop)===0;
    // If both ends of the band are moving, skip all column searches.
    if(!same(top,top+16)&&!same(end-16,end))return band;
    let left=stride,right=0;
    function expand(row){
        if(left&&!same(row,row+left)){
            let lo=0,hi=left;
            while(hi-lo>16){
                const mid=lo+Math.ceil((hi-lo)/32)*16;
                if(same(row+lo,row+mid))lo=mid;
                else hi=mid;
            }
            left=lo;
        }
        if(right<stride&&!same(row+right,row+stride)){
            let lo=right,hi=stride;
            while(hi-lo>16){
                const mid=lo+Math.ceil((hi-lo)/32)*16;
                if(same(row+mid,row+hi))hi=mid;
                else lo=mid;
            }
            right=hi;
        }
    }
    // The top and bottom rows differ by construction. Check the two
    // remaining margins together at each row boundary. If either differs,
    // widen the rectangle. Already verified pixels stay inside or outside
    // the larger rectangle correctly, including non-aligned JPEG edges.
    expand(top);
    const last=end-stride;
    if(last!==top)expand(last);
    for(let row=top+stride;row<end;row+=stride){
        if(right-left>=stride*0.94)return band;
        if(!same(row-stride+right,row+left)){
            expand(row-stride);
            expand(row);
        }
    }
    return right-left>=stride*0.94?band:{x:left/4,y:band.y,w:(right-left)/4,rows:band.rows};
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
FrameDelta.band=(frame,band,spare)=>{
    const stride=frame.width*4;
    if(band.w===undefined||band.w===frame.width)return frame.rgba.slice(band.y*stride,(band.y+band.rows)*stride);
    const rowBytes=band.w*4,size=rowBytes*band.rows;
    const pixels=spare&&spare.length===size?spare:Buffer.allocUnsafe(size);
    let source=band.y*stride+band.x*4;
    for(let row=0;row<band.rows;row++,source+=stride)frame.rgba.copy(pixels,row*rowBytes,source,source+rowBytes);
    return pixels;
};
module.exports=FrameDelta;
// Sends decoded frames to the frontend channel: only the changed band, never
// a frame for an unchanged picture, and a full frame after any reset
// (new connection, new foreground generation, keyframe request).
FrameDelta.sender=function(options){
    const delta=new FrameDelta();let channel=null,generation=null,spare=null;
    const reset=()=>{delta.reset();spare=null;};
    // A pending pixel write can already be several megabytes. Keep only
    // one queued write by default so control replies can pass when it drains.
    const maxPending=options.maxPending===undefined?0:options.maxPending;
    // Let the decoder wait before allocating an RGBA frame when the frontend
    // socket is already backed up. send() rechecks this after decoding too.
    const canSend=owner=>!!owner&&options.allowed()&&owner.pending()<=maxPending;
    return {
        reset,
        canSend(){return canSend(options.owner());},
        send(frame){
            const owner=options.owner();if(!canSend(owner))return false;
            const gen=options.generation()>>>0;
            if(owner!==channel||gen!==generation){channel=owner;generation=gen;reset();}
            // A 0.12 frontend does not announce protocol 2 and gets the old
            // full-frame format, so updating runtime and app in either order
            // never shows a black page.
            if(owner.frameProtocol!==2){
                const h=Buffer.alloc(12);h.writeUInt32LE(gen,0);h.writeUInt32LE(frame.width,4);h.writeUInt32LE(frame.height,8);
                owner.sendParts(2,[h,frame.rgba]);return true;
            }
            let band=delta.diff(frame);if(!band)return false;
            if(owner.frameRects)band=narrow(frame,delta.sent,band);
            const pixels=FrameDelta.band(frame,band,spare);
            spare=null;
            // Side bars often leave the same large video rectangle for
            // hundreds of frames. Repack it in one buffer once the Unix
            // socket releases it. Never recycle slices of decoded images.
            const recycle=options.reuseBuffers&&band.w!==undefined&&pixels.length>=16384;
            owner.sendParts(2,[FrameDelta.header(gen,frame,band),pixels],recycle?()=>{
                if(delta.sent===frame)spare=pixels;
            }:undefined);
            delta.commit(frame);return true;
        }
    };
};
