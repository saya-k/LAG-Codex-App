'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const modules = ['quota','models','projects','activity','trend'];
const defaults = {autoStart:true,followCodex:true,closeToTray:true,autoUpdate:true,
  order:modules,hidden:[],refreshSeconds:15,recording:true,folder:''};
const local = dir => typeof dir === 'string' && path.isAbsolute(dir) && !/^[\\/]{2}/.test(dir);
function check(current,patch,allowFolder=false) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw Error('无效的选项。');
  const result = structuredClone(current);
  for (const [k,v] of Object.entries(patch)) {
    if (Object.hasOwn(defaults,k) && typeof defaults[k]==='boolean' && typeof v==='boolean') result[k]=v;
    else if (k==='refreshSeconds' && [15,30,60].includes(v)) result[k]=v;
    else if (k==='folder' && allowFolder && (v==='' || local(v))) result[k]=v;
    else if ((k==='order'||k==='hidden') && Array.isArray(v) && new Set(v).size===v.length &&
      v.every(id=>modules.includes(id)) && (k==='hidden'||v.length===modules.length)) result[k]=[...v];
    else throw Error('不支持的设置。');
  }
  const on = id => !result.hidden.includes(id);
  if (!modules.slice(0,3).some(on) || !['quota','models','activity','trend'].some(on))
    throw Error('今日和历史页面都需要至少保留一个模块。');
  return result;
}

function createOptions(profile) {
  const file=path.join(profile,'workday-options.json');
  let current=structuredClone(defaults);
  let damaged=false,fresh=false;
  try { current=check(current,JSON.parse(fs.readFileSync(file,'utf8')),true); }
  catch(e){
    if(e.code==='ENOENT') fresh=true;
    else {
      damaged=true;
      Object.assign(current,{autoStart:false,followCodex:false,recording:false,autoUpdate:false});
    }
  }
  // Claim a new profile *before* touching OS login settings. A later launch
  // must not re-enable an item disabled from the system preferences.
  function initialize() {
    if(!fresh)return false;
    fresh=false;
    try { fs.writeFileSync(file,JSON.stringify(current,null,2),{flag:'wx',mode:0o600}); }
    catch(e){if(e.code==='EEXIST')return false;throw e;}
    return true;
  }
  function read(){return structuredClone(current);}
  function save(next) {
    const temp=path.join(profile,'.workday-options-'+randomUUID()+'.tmp');
    try{
      fs.writeFileSync(temp,JSON.stringify(next,null,2),{flag:'wx',mode:0o600});
      if(damaged)fs.copyFileSync(file,file+'.'+randomUUID()+'.bak',fs.constants.COPYFILE_EXCL);
      fs.renameSync(temp,file);
      current=next;
      damaged=false;
    }finally{try{fs.unlinkSync(temp);}catch{/* A committed file has no temporary copy. */}}
  }
  // Form controls can issue overlapping requests; apply them in click order.
  let tail=Promise.resolve();
  function update(patch,apply,allowFolder=false,readLogin) {
    const job=tail.then(async()=>{
      const before=read();
      if(readLogin && Object.hasOwn(patch||{},'autoStart'))before.autoStart=readLogin();
      const next=check(before,patch,allowFolder);
      if(apply)await apply(next,before);
      try{save(next);}
      catch(e){
        if(apply)await apply(before,next);
        throw Error('保存设置失败，请检查本机目录权限。',{cause:e});
      }
      return read();
    });
    tail=job.catch(()=>{});
    return job;
  }
  return {read,update,initialize};
}
module.exports={createOptions,check};
