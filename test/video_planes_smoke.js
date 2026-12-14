'use strict';
// Small synthetic 34x26 red JPEG. Both dimensions exercise partial DCT blocks.
const assert=require('assert');
const jpeg=Buffer.from('/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABgEBAQEAAAAAAAAAAAAAAAAAAAYHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAGgAiAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AiwEo38AAAAAAAAAB/9k=','base64');
const {decode}=require(process.argv[2]+'/backend/video_planes.node');
const size=34*26*3/2;
const buffer=Buffer.alloc(size+64,123);
assert.strictEqual(decode(jpeg,buffer.slice(0,size)),(34<<16)|26);
for(let i=0;i<34*26;i++)assert(Math.abs(buffer[i]-76)<4);
for(let i=34*26;i<34*26*1.25;i++)assert(Math.abs(buffer[i]-85)<4);
for(let i=34*26*1.25;i<size;i++)assert(buffer[i]>250);
assert(buffer.slice(size).equals(Buffer.alloc(64,123)));
assert.strictEqual(decode(jpeg,buffer.slice(0,size-1)),0);
assert.strictEqual(decode(jpeg.slice(0,80),buffer),0);
console.log('Native video color planes, partial blocks and short buffers passed');
