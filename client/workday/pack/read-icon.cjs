'use strict';
// The Windows packer uses a solid NSIS/zlib stream. Read only a matching
// icon block; never execute an installer, unpack its paths or use external tools.
const fs=require('node:fs');
const zlib=require('node:zlib');
const assert=require('node:assert/strict');
const installer=fs.readFileSync(process.argv[2]);
const offset=installer.indexOf('NullsoftInst');
assert.ok(offset>0 && (offset-8)%512===0);
assert.equal(installer.readUInt32LE(offset-4),0xdeadbeef);
assert.equal(zlib.crc32(installer.subarray(512,-4)),installer.readUInt32LE(installer.length-4));
const data=zlib.inflateRawSync(installer.subarray(offset+20),{maxOutputLength:512*1024**2});
assert.equal(data.readUInt32LE(0),installer.readUInt32LE(offset+12));
const images=[];
for(let i=0;i<data.length;){
  const n=data.readUInt32LE(i);
  assert.ok(i+4+n<=data.length);
  const block=data.subarray(i+4,i+4+n);
  i+=4+n;
  if(n<40||n>4*1024**2||block.toString('hex',0,8)!=='89504e470d0a1a0a')continue;
  if(block.readUInt32BE(16)===1024 && block.readUInt32BE(20)===1024 && block[25]===6)images.push(block);
}
assert.equal(images.length,1,'Expected a single deduplicated 1024px RGBA brand image');
fs.writeFileSync(process.argv[3],images[0],{flag:'wx'});
