'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {verifyIcon}=require('../pack/verify-icon.cjs');

// Minimal PE32+ resource tree: one 128px icon larger than 64 KiB.
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lag-icon-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const bin=path.join(root,'test.exe'),ico=path.join(root,'test.ico');
  const n=67624,image=Buffer.alloc(22+n);
  image.writeUInt16LE(1,2);image.writeUInt16LE(1,4);
  image[6]=image[7]=128;image[10]=1;image[12]=32;
  image.writeUInt32LE(n,14);image.writeUInt32LE(22,18);image[22]=40;
  const b=Buffer.alloc(1024+n);
  b.write('MZ');b.writeUInt32LE(64,60);b.write('PE',64);
  b.writeUInt16LE(1,70);b.writeUInt16LE(240,84);b.writeUInt16LE(0x20b,88);
  b.writeUInt32LE(16,196);b.writeUInt32LE(4096,216);b.writeUInt32LE(b.length-512,220);
  b.writeUInt32LE(4096,340);b.writeUInt32LE(b.length-512,344);b.writeUInt32LE(512,348);
  function directory(p,...entries){
    b.writeUInt16LE(entries.length,512+p+14);
    for(const [i,[id,target]] of entries.entries()){
      b.writeUInt32LE(id,512+p+16+i*8);
      b.writeUInt32LE(target,512+p+20+i*8);
    }
  }
  directory(0,[3,0x80000020],[14,0x80000038]);
  directory(32,[1,0x80000050]);directory(56,[1,0x80000068]);
  directory(80,[1033,128]);directory(104,[1033,144]);
  b.writeUInt32LE(4608,640);b.writeUInt32LE(n,644);
  b.writeUInt32LE(4352,656);b.writeUInt32LE(20,660);
  image.copy(b,768,0,18);b.writeUInt16LE(1,786);image.copy(b,1024,22);
  const correct=Buffer.from(b);
  b.writeUInt16LE(0,784);
  fs.writeFileSync(bin,b);fs.writeFileSync(ico,image);
  return {bin,ico,b,correct};
}
test('repairs truncated DWORD only, and a subsequent verification changes nothing',t=>{
  const {bin,ico,correct}=fixture(t);
  verifyIcon(bin,ico);assert.deepEqual(fs.readFileSync(bin),correct);
  verifyIcon(bin,ico);assert.deepEqual(fs.readFileSync(bin),correct);
});
test('refuses different icon data, unrelated errors and signed files without writing',t=>{
  const {bin,ico,b}=fixture(t);
  for(const pos of [1024,782,232]){
    const bad=Buffer.from(b);bad[pos]^=1;fs.writeFileSync(bin,bad);
    assert.throws(()=>verifyIcon(bin,ico));assert.deepEqual(fs.readFileSync(bin),bad);
  }
});
