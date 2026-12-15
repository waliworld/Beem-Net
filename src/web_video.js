'use strict';
// One browser, one audio clock. Redirect eligible fullscreen paints directly
// to the renderer's three-slot video file. No page URL, keys or cookies cross
// this boundary. Older engines and renderers continue using the image channel.
const fs=require('fs');
const {MovieFrames,openSurface}=require('./movie_surface');
let planes;
try{planes=require('./video_planes.node');}catch(ignore){}

class WebVideo {
    constructor(uid,notify,codec=planes){
        this.uid=uid;this.notify=notify;this.codec=codec;
    }
    open(token){
        this.close();
        if(!this.codec)throw Error('Video layer unavailable');
        const fd=openSurface(this.uid,token);
        this.active={token,fd};
    }
    close(){
        const s=this.active;
        if(!s)return;
        this.active=null;
        try{fs.closeSync(s.fd);}catch(ignore){}
        this.notify({token:s.token,ready:false});
    }
    write(jpeg){
        const s=this.active;
        if(!s)return false;
        try{
            // The renderer keeps displaying the last complete surface.
            // Identical browser paints need neither JPEG conversion nor a
            // shared-memory write. A reopened layer has no previous frame.
            if(s.jpeg&&s.jpeg.equals(jpeg))return true;
            // Allocate only on entry. Subsequent frames reuse the same planes.
            if(!s.buffer)s.buffer=Buffer.allocUnsafe(1280*720*3/2);
            const shape=this.codec.decode(jpeg,s.buffer);
            if(!shape||s.shape&&shape!==s.shape)throw Error('Unsupported or changed video format');
            const first=!s.writer;
            if(first){
                s.shape=shape;
                const w=shape>>>16,h=shape&65535;
                s.writer=new MovieFrames(s.fd,w,h,true);
                s.pixels=s.buffer.slice(0,s.writer.frameSize);
            }
            s.writer.write(s.pixels);
            if(Buffer.isBuffer(jpeg))s.jpeg=jpeg;
            if(first)this.notify({token:s.token,ready:true});
            return true;
        }catch(ignore){
            this.close();
            return false;
        }
    }
}
module.exports=WebVideo;
