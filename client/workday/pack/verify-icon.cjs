'use strict';
const fs=require('node:fs');

// For the unsigned x64 Electron staging copy only. Some rcedit releases
// write a WORD instead of a DWORD for large GRPICONDIRENTRY.dwBytesInRes.
function verifyIcon(binaryPath,icoPath){
  const exe=fs.readFileSync(binaryPath),ico=fs.readFileSync(icoPath);
  const u16=p=>exe.readUInt16LE(p),u32=p=>exe.readUInt32LE(p);
  const check=ok=>{if(!ok)throw Error('Unexpected PE or mismatched LAG icon resource');};
  const pe=u32(60),opt=pe+24;
  check(u16(0)===0x5a4d && u32(pe)===0x4550 && u16(opt)===0x20b && u32(opt+108)>=5);
  check(!u32(opt+144) && !u32(opt+148) && !u32(opt+64)); // no signature or checksum
  function offset(rva){
    for(let i=0;i<u16(pe+6);i++){
      const s=opt+u16(pe+20)+40*i,delta=rva-u32(s+12);
      if(delta>=0 && delta<u32(s+16))return u32(s+20)+delta;
    }
    throw Error('Invalid resource RVA');
  }
  const root=offset(u32(opt+128));
  function resource(type,id){
    let dir=root;
    for(const key of [type,id,undefined]){
      const count=u16(dir+12)+u16(dir+14);
      if(key===undefined)check(count===1);
      let p=dir+16;
      for(let i=0;i<count && key!==undefined && u32(p)!==key;i++)p+=8;
      check(p<dir+16+count*8);
      const link=u32(p+4);
      check((link>=0x80000000)===(key!==undefined));
      dir=root+(link&0x7fffffff);
    }
    const pos=offset(u32(dir)),len=u32(dir+4);
    check(pos>=root && pos+len<=root+u32(opt+132) && pos+len<=exe.length);
    return exe.subarray(pos,pos+len);
  }
  const group=resource(14,1),count=ico.readUInt16LE(4),fixes=[];
  check(ico.readUInt32LE(0)===65536 && count && group.length===6+count*14);
  check(group.subarray(0,6).equals(ico.subarray(0,6)));
  for(let i=0;i<count;i++){
    const a=6+i*16,b=6+i*14;
    const size=ico.readUInt32LE(a+8),start=ico.readUInt32LE(a+12);
    const frame=resource(3,group.readUInt16LE(b+12));
    check(group.subarray(b,b+8).equals(ico.subarray(a,a+8)));
    check(size && frame.length===size && frame.equals(ico.subarray(start,start+size)));
    const old=group.readUInt32LE(b+8);
    if(old!==size){
      check(old===(size&0xffff));
      fixes.push(b+8);
      group.writeUInt32LE(size,b+8);
    }
  }
  if(fixes.length){
    const fd=fs.openSync(binaryPath,'r+');
    try{
      for(const p of fixes)check(fs.writeSync(fd,group,p,4,group.byteOffset-exe.byteOffset+p)===4);
    }finally{fs.closeSync(fd);}
  }
  return {frames:count,corrected:fixes.length};
}
module.exports={verifyIcon};
