'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const {canInstall,handoff,takeResult,testing:{verify,nsisHeader,replace,cleanSwap,checkWindows,registryText,checkedRegistration,failure}}=require('../update-install.cjs');
const win=process.platform==='win32';
const entry=win?'LAG Codex.exe':'Contents/MacOS/LAG Codex';
const resources=win?'resources/app':'Contents/Resources/app';
const current='0.63.1-work.10',version='1.0.0';
function scratch(t){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'工作版 交接 & (测试)-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  return root;
}
function fixture(t){
  const root=scratch(t);
  const dir=path.join(root,win?'OpenTokenMonitorWork':'LAG Codex.app');
  const swap=fs.mkdtempSync(path.join(root,'.lag-change-'));
  const file=path.join(dir,entry);
  const starts=[],reports=[],restores=[];
  function write(v,author='saya-k'){
    const app=path.join(dir,resources);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.mkdirSync(path.join(app,'workday'),{recursive:true});
    fs.writeFileSync(file,v);
    fs.writeFileSync(path.join(app,'workday/entry.cjs'),'');
    fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({
      version:v,author,name:'open-token-monitor-work',main:'workday/entry.cjs',productName:'LAG Codex'
    }));
  }
  write(current);
  const actions={
    dir,swap,current,version,
    install:async()=>write(version),
    restore:async()=>restores.push(current),
    start:async v=>{starts.push(v);return 'started'},
    record:report=>reports.push(report)
  };
  return {actions,dir,swap,file,starts,reports,restores,write};
}
test('refuse uninstalled and development runtimes without attempting a handoff',async t=>{
  const info={execPath:process.execPath,platform:process.platform,packaged:true,pid:process.pid,profile:scratch(t)};
  assert.equal(canInstall(info),false);
  assert.equal(canInstall({...info,packaged:false}),false);
  assert.equal(canInstall({...info,execPath:'C:\\Windows\\System32\\example.exe'}),false);
  assert.equal(takeResult(info),null);
  await assert.rejects(handoff(info),{code:'UPDATE_PATH'});
  assert.deepEqual(fs.readdirSync(info.profile),[]);
});
test('recheck installer bytes and reject version prefix, tampering, truncation or wrong branding',async t=>{
  const file=path.join(scratch(t),'LAG-Codex-Setup.exe');
  const header='CompanyName\0\0saya-k\0ProductName\0\0LAG Codex\0ProductVersion\0'+current+'\0';
  const bytes=Buffer.from(header,'utf16le');
  fs.writeFileSync(file,bytes);
  const input={file,version:current,size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  nsisHeader(header,current);
  assert.throws(()=>nsisHeader(header,'0.63.1-work.1'),{code:'UPDATE_INVALID'});
  assert.throws(()=>nsisHeader(header.replace('saya-k','other'),current),{code:'UPDATE_INVALID'});
  await verify(input);
  await assert.rejects(verify({...input,size:input.size-1}),{code:'UPDATE_INVALID'});
  bytes[0]^=1;fs.writeFileSync(file,bytes);
  await assert.rejects(verify(input),{code:'UPDATE_INVALID'});
});
test('commit verified tree and preserve unrelated sibling files',async t=>{
  const f=fixture(t);
  const keep=path.join(path.dirname(f.dir),'other');
  fs.writeFileSync(keep,'unchanged');
  assert.equal(await replace(f.actions),'started');
  assert.deepEqual(f.starts,[version]);
  assert.deepEqual(f.reports,[{ok:true,active:version,version}]);
  assert.equal(fs.readFileSync(f.file,'utf8'),version);
  assert.equal(fs.readFileSync(keep,'utf8'),'unchanged');
  assert.equal(fs.existsSync(f.swap),false);
  assert.deepEqual(f.restores,[]);
});
for(const kind of ['partial write','wrong publisher','wrong version','early exit']){
  test('roll back the old tree and relaunch only this app on '+kind,async t=>{
    const f=fixture(t);
    if(kind==='early exit'){
      f.actions.start=async v=>{f.starts.push(v);return v===version?'failed':'started'};
    }else{
      f.actions.install=async()=>{
        if(kind==='wrong version')return f.write(current);
        if(kind==='wrong publisher')return f.write(version,'unknown');
        fs.mkdirSync(f.dir);fs.writeFileSync(path.join(f.dir,'partial'),'x');
        throw Error('installer failed');
      };
    }
    assert.equal(await replace(f.actions),'restored');
    assert.deepEqual(f.starts,kind==='early exit'?[version,current]:[current]);
    assert.deepEqual(f.restores,[current]);
    const stage=kind==='early exit'?'RESTART':kind==='partial write'?'INSTALL':
      kind==='wrong publisher'?'APP_MANIFEST':'INSTALLED_APP';
    assert.deepEqual(f.reports.at(-1),{ok:false,active:current,version,failure:{stage,
      code:kind==='wrong publisher'?'UPDATE_PATH':kind==='wrong version'?'UPDATE_INVALID':'UPDATE_HELPER'}});
    assert.equal(fs.readFileSync(f.file,'utf8'),current);
    assert.equal(fs.existsSync(path.join(f.dir,'partial')),false);
    assert.equal(fs.existsSync(f.swap),false);
  });
}
test('a slow launch or pending OS prompt keeps both copies intact',async t=>{
  const f=fixture(t);
  f.actions.start=async()=> 'waiting';
  assert.equal(await replace(f.actions),'waiting');
  assert.equal(fs.readFileSync(f.file,'utf8'),version);
  assert.equal(fs.readFileSync(path.join(f.swap,'previous',entry),'utf8'),current);
});
test('refused restore keeps the recovery copy instead of cleaning it',async t=>{
  const f=fixture(t);
  f.actions.install=async()=>{
    fs.writeFileSync(f.dir,'occupied');
    throw Error('failure');
  };
  await assert.rejects(replace(f.actions),{code:'UPDATE_PATH'});
  assert.equal(fs.readFileSync(path.join(f.swap,'previous',entry),'utf8'),current);
  assert.equal(fs.readFileSync(f.dir,'utf8'),'occupied');
});
test('never clean arbitrary directories or substituted junctions',t=>{
  const f=fixture(t);
  assert.throws(()=>cleanSwap(f.dir,f.dir),{code:'UPDATE_PATH'});
  const link=path.join(path.dirname(f.dir),'.lag-change-Ab234Z');
  fs.symlinkSync(f.dir,link,win?'junction':'dir');
  assert.throws(()=>cleanSwap(f.dir,link),{code:'UPDATE_PATH'});
  assert.equal(fs.readFileSync(f.file,'utf8'),current);
});
test('registry uses exact path match and named values, tolerates Unicode and absent display size',async()=>{
  const dir='D:\\路径 & 1',location='    InstallLocation    REG_SZ    '+dir+'\r\n';
  const fields=location+'    DisplayVersion    REG_SZ    '+current+'\r\n    EstimatedSize Backup    REG_DWORD    0xff\r\n';
  for(const enc of ['utf16le','utf8']){
    for(const [extra,size] of [['',null],['    EstimatedSize    REG_DWORD    0x6235e\r\n','0x6235e']]){
      const calls=[];
      const query=async args=>{
        calls.push(args);
        return registryText(Buffer.from('\r\nHKEY_CURRENT_USER\\Software\\Test\r\n'+(args.includes('/f')?location:fields+extra),enc));
      };
      assert.equal(await checkWindows(dir,current,query),size);
      assert.deepEqual(calls[0].slice(2),['/f',dir,'/d','/e']);
      assert.equal(calls.length,2);
    }
  }
});
test('retry a transient registration mismatch once but never accept a lasting mismatch',async()=>{
  const loc='InstallLocation REG_SZ C:\\App',ver='DisplayVersion REG_SZ '+current;
  for(const [result,stage] of [[ver,null],[ver+'0','REG_VERSION'],['Other'+ver,'REG_VERSION'],
    [ver+'\nEstimatedSize REG_DWORD 0x127bad00junk','REG_SIZE']]){
    let reads=0,waits=0;
    const checked=checkWindows('C:\\App',current,async args=>args.includes('/f')?loc:++reads===1?ver+'0':result,async()=>waits++);
    if(stage)await assert.rejects(checked,{code:'UPDATE_PATH',stage});
    else assert.equal(await checked,null);
    assert.equal(reads,2);assert.equal(waits,1);
  }
  await assert.rejects(checkWindows('C:\\App',current,async()=> 'Other'+loc,async()=>{}),{stage:'REG_PATH'});
});
test('IPC preserves a checked stage and I/O errors without leaking commands or untrusted fields',()=>{
  assert.deepEqual(failure({code:'EPERM',stage:'WORKER_DIR',message:'private'}),{code:'EPERM',stage:'WORKER_DIR'});
  assert.deepEqual(failure({code:'unknown',stage:'C:\\User\\path'}),{code:'UPDATE_HELPER',stage:'HELPER'});
});
test('registration rollback failure is reported even when the original files restart',async t=>{
  const f=fixture(t);
  f.actions.install=async()=>{throw Error('stalled')};
  f.actions.restore=async()=>{throw Object.assign(Error('permission'),{code:'EACCES'})};
  assert.equal(await replace(f.actions),'restored');
  assert.deepEqual(f.starts,[current]);
  assert.deepEqual(f.reports.at(-1).failure,{code:'EACCES',stage:'REG_RESTORE'});
});

// Mock both transports, including on Windows: no process, registry or file access.
function stale(build=6,installed=12){
  const dir='C:\\Users\\中文 测试\\AppData\\Local\\Programs\\OpenTokenMonitorWork';
  const app='0.63.1-work.'+installed,pe='0.63.1.'+installed;
  const image={publisher:'saya-k',name:'LAG Codex',file:pe};
  const remove='"'+dir+'\\Uninstall.exe"';
  const data={root:dir,InstallLocation:dir,DisplayVersion:'0.63.1-work.'+build,
    Publisher:build<8?'Open Token Monitor · 本地定制版':'saya-k',
    DisplayName:build<8?'Open Token Monitor 工作版':'LAG Codex',
    DisplayIcon:'"'+dir+'\\resources\\app\\assets\\icon.ico",0',UninstallString:remove,QuietUninstallString:remove+' /S',
    exe:{...image,product:pe,original:'LAG Codex.exe'},uninstall:{...image,product:app}};
  const state={reads:0,locals:0,writes:0,data,app};
  const denied=stage=>Object.assign(Error('test'),{code:'UPDATE_PATH',stage,observed:state.observed??data.DisplayVersion});
  const check=async(d,v)=>{
    assert.equal(d,dir);assert.equal(v,app);
    if(state.denied||data.DisplayVersion!==app)throw denied(state.denied||'REG_VERSION');
  };
  const checkLocal=()=>{
    state.locals++;
    if(state.locals===2)state.beforeWrite?.();
  };
  const inspect=async(previous,next)=>{
    state.reads++;
    if(previous){
      if(previous.snapshot!==JSON.stringify(data))throw Error('changed while checking');
      assert.equal(next,app);
      if(state.readOnly)throw Error('read only');
      state.writes++;
      if(!state.noop)data.DisplayVersion=next;
    }
    return {snapshot:JSON.stringify(data),data:structuredClone(data)};
  };
  state.run=()=>checkedRegistration(dir,app,checkLocal,inspect,check);
  return state;
}
test('registration preflight repairs only the stale display version of a recognized install',async()=>{
  for(const [build,installed] of [[6,12],[7,13],[8,12],[13,14],[14,15],[15,16]]){
    const f=stale(build,installed);
    if(build===7)f.data.Publisher='saya-k';
    const before=structuredClone(f.data);
    await f.run();
    assert.deepEqual(f.data,{...before,DisplayVersion:f.app});
    await f.run();
    assert.deepEqual([f.locals,f.reads,f.writes],[2,2,1]);
  }
});
test('never fix another product, foreign command, incompatible image or unknown/newer version',async()=>{
  for(const change of [
    d=>d.root='D:\\Other',d=>d.InstallLocation+='2',d=>d.UninstallString+=' /extra',d=>d.QuietUninstallString='',
    d=>d.DisplayIcon='C:\\wrong.ico',d=>d.DisplayName='LAG Codex',d=>d.Publisher='someone',
    d=>d.exe.original='wrong.exe',d=>d.exe.product='0.63.1.13',d=>d.exe.name='other',
    d=>d.exe.publisher='other',d=>d.uninstall.product='0.63.1-work.9',d=>d.uninstall.publisher='other',
    d=>d.uninstall.file='0.63.1.99',d=>delete d.uninstall,
    ...['0.63.1-work.13','0.63.1-work.2','0.63.1-work.06','0.63.1-work.6x','1.0.0',''].map(v=>d=>d.DisplayVersion=v)
  ]){
    const f=stale();change(f.data);
    await assert.rejects(f.run(),{code:'UPDATE_PATH'});
    assert.equal(f.writes,0);
  }
});
test('registration repair fails closed on changed files, refused writes or failed readback',async()=>{
  const wrongPath=stale();wrongPath.denied='REG_PATH';
  await assert.rejects(wrongPath.run(),{stage:'REG_PATH'});
  assert.equal(wrongPath.reads,0);
  const split=stale();split.observed='0.63.1-work.7';
  await assert.rejects(split.run(),{stage:'REG_VERSION'});
  assert.equal(split.writes,0);
  const swapped=stale();swapped.beforeWrite=()=>{swapped.data.DisplayVersion='0.63.1-work.13'};
  const denied=stale();denied.readOnly=true;
  const unchanged=stale();unchanged.noop=true;
  for(const f of [swapped,denied,unchanged]){
    await assert.rejects(f.run(),{code:'UPDATE_PATH',stage:'REG_REPAIR'});
    assert.equal(f.writes,f===unchanged?1:0);
  }
  assert.equal(swapped.data.DisplayVersion,'0.63.1-work.13');
});
