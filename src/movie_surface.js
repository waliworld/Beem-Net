'use strict';

const fs=require('fs');
const {randomBytes}=require('crypto');
const {O_CREAT,O_EXCL,O_NOFOLLOW,O_RDWR}=fs.constants;
const HEADER=64,SLOTS=3;

function framePath(uid,token){
    if(!Number.isInteger(uid)||uid<0||typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token))throw new Error('Invalid movie surface');
    return '/dev/shm/mgu-video-beem-'+uid+'-'+token;
}

function openSurface(uid,token){
    const filename=framePath(uid,token);
    const stat=fs.lstatSync(filename);
    if(!stat.isFile())throw new Error('Invalid movie surface');
    const fd=fs.openSync(filename,O_RDWR|O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try{
        const opened=fs.fstatSync(fd);
        if(!opened.isFile()||opened.ino!==stat.ino||opened.dev!==stat.dev||opened.nlink!==1||opened.uid!==uid||
            opened.gid!==uid||opened.size!==0||(opened.mode&0o777)!==0o660)throw new Error('Invalid movie surface');
        return fd;
    }catch(error){fs.closeSync(fd);throw error;}
}

function createSurface(){
    const token=randomBytes(16).toString('hex');
    const path=framePath(process.getuid(),token);
    const fd=fs.openSync(path,O_CREAT|O_EXCL|O_NOFOLLOW|O_RDWR,0o660);
    try{
        fs.fchownSync(fd,process.getuid(),process.getuid());
        fs.fchmodSync(fd,0o660);
    }catch(error){fs.unlinkSync(path);throw error;}
    finally{fs.closeSync(fd);}
    return {token,path,remove(){try{fs.unlinkSync(path);}catch(error){if(error.code!=='ENOENT')throw error;}}};
}

// MGVF v1, limited-range BT.709 I420. Publish completed frames only. Copy
// partial chunks straight into the staging slot to avoid buffering a frame.
class MovieFrames {
    constructor(fd,width,height,jpeg=false){
        this.fd=fd;
        this.frameSize=width*height*3/2;
        this.sequence=0;
        this.slot=1;
        this.offset=0;
        this.latest=Buffer.alloc(8);
        const header=Buffer.alloc(HEADER);
        [0x4656474d,1,width,height,0,0,SLOTS,jpeg?0:1,jpeg?1:0].forEach((word,i)=>header.writeUInt32LE(word,i*4));
        fs.ftruncateSync(fd,HEADER+SLOTS*this.frameSize);
        if(fs.writeSync(fd,header,0,HEADER,0)!==HEADER)throw new Error('Incomplete movie header');
    }
    write(chunk){
        let at=0;
        while(at<chunk.length){
            const length=Math.min(chunk.length-at,this.frameSize-this.offset);
            const position=HEADER+this.slot*this.frameSize+this.offset;
            const written=fs.writeSync(this.fd,chunk,at,length,position);
            if(!written)throw new Error('Incomplete movie frame');
            at+=written;
            this.offset+=written;
            if(this.offset===this.frameSize){
                this.sequence=(this.sequence+1)>>>0;
                this.latest.writeUInt32LE(this.sequence,0);
                this.latest.writeUInt32LE(this.slot,4);
                if(fs.writeSync(this.fd,this.latest,0,8,16)!==8)throw new Error('Incomplete movie sequence');
                this.offset=0;
                this.slot=(this.slot+1)%SLOTS;
            }
        }
    }
}

module.exports={createSurface,framePath,MovieFrames,openSurface};
