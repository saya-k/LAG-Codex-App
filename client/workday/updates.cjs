'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {repo,parse,compare,page,candidate,authenticate,latest,latestSigned,signed,download,discard}=require('./update-release.cjs');
const interval=12*60*60*1000;
const warning='未验证发布签名，仅可前往发布页查看。';
const reasons={
  REG_PATH:'无法确认系统登记的安装位置',REG_READ:'无法读取安装登记',
  REG_VERSION:'登记版本与本机版本不一致',REG_SIZE:'系统登记的安装大小格式异常',
  REG_IDENTITY:'无法确认安装登记归属，请从发布页手动安装',
  REG_REPAIR:'安装登记修复未通过复核，请从发布页手动安装',
  REG_RESTORE:'安装登记未恢复，请用正式包修复安装',
  APP_VERSION:'磁盘版本已变化，请重启再试',APP_ROOT:'安装位置不匹配',APP_MANIFEST:'应用信息不匹配',
  PROFILE:'更新数据目录不匹配',PACKAGE_PATH:'下载位置不匹配',REALPATH:'目录指向其他位置',
  ABSOLUTE:'安装路径不符合要求',FILE_TYPE:'安装文件类型异常',RUNTIME:'运行环境不支持更新',
  PLATFORM:'此平台不支持更新',CALLER:'更新进程校验失败',PARENT_PID:'安装助手父进程不匹配',
  WORKER_EXE:'安装助手路径不匹配',WORKER_DIR:'助手工作目录不匹配',
  RECHECK:'安装前复核未通过',MOVE:'原程序仍在使用或无法移动',INSTALL:'安装程序未成功完成',
  INSTALLED_APP:'新版应用验证失败',RESTART:'新版启动失败',RECEIPT:'无法写入更新回执',
  PREFLIGHT:'安装预检失败',HELPER:'安装助手未就绪',DOWNLOAD:'下载文件写入失败'
};
const io={EACCES:'访问被拒绝',EPERM:'系统不允许此操作',EROFS:'目录只读',EBUSY:'文件被占用',
  ENOSPC:'磁盘空间不足',ENOENT:'缺少必要文件'};
function networkMessage(err,stage){
  if(err.code==='UPDATE_LIMIT')return 'GitHub 请求次数已达上限，请稍后重试。';
  if(err.name==='TimeoutError'||/TIMED_OUT|TIMEOUT/.test(err.message))
    return stage+'超时，请检查系统代理或稍后重试。';
  if(err.code==='UPDATE_HTTP')return stage+'失败（HTTP '+err.status+'），请稍后重试。';
  if(/^net::ERR_/.test(err.message)||err.message==='fetch failed')
    return stage+'失败，请检查网络或系统代理。';
  return '';
}
function createUpdates({profile,version,platform=process.platform,widget,shell,installer,execPath=process.execPath,
  packaged=false,onChange=()=>{},quit=()=>{},publicKey=require('./update-key.json').spki,
  fetchImpl=globalThis.fetch,offline=Boolean(process.env.WORKDAY_SMOKE_DIR||process.env.GITHUB_ACTIONS==='true')}){
  const cache=path.join(profile,'workday-release.json');
  const location={profile,platform,execPath,packaged};
  const supported=installer?.canInstall(location)===true;
  let enabled=false,started=false,stopped=false,timer,pending,transfer,lastManual=-Infinity;
  let offer=null,checkedAt=0,snooze='',phase='idle',message='',progress=0,show=false;
  const newerMajor=o=>!!o?.doc&&parse(o.version)[0]>parse(version)[0];
  const required=()=>newerMajor(offer);
  const locked=()=>required()||phase==='installing';
  const now=Date.now();
  try{
    const st=fs.lstatSync(cache);
    if(st.isFile()&&st.size<=65536){
      const data=JSON.parse(fs.readFileSync(cache,'utf8'));
      // Only a verified, newer document can restore an update gate after restart.
      if(data.doc){
        const saved=authenticate(data.doc,publicKey,platform);
        if(compare(saved.version,version)>0){offer=saved;phase='available';}
      }
      // One fresh check after upgrading the transport. Never clear a signed
      // offer or its dismissal just because an old connection timed out.
      if((data.network===1||data.doc)&&data.local===version&&Number.isSafeInteger(data.checkedAt)&&data.checkedAt>0&&data.checkedAt<=now)
        checkedAt=data.checkedAt;
      if(parse(data.snooze))snooze=data.snooze;
    }
  }catch{/* A malformed file is not evidence that a major update is required. */}
  function report(e,target,step){
    const stage=Object.hasOwn(reasons,e.stage)?e.stage:step;
    const code=Object.hasOwn(io,e.code)||['UPDATE_PATH','UPDATE_INVALID','UPDATE_HELPER'].includes(e.code)
      ?e.code:'UPDATE_HELPER';
    const reason=stage==='REG_RESTORE'?reasons[stage]:Object.hasOwn(io,code)?io[code]:code==='UPDATE_INVALID'?'安装包复核未通过':
      code==='UPDATE_PATH'&&stage==='HELPER'?'安装路径校验未通过':reasons[stage];
    // One local snapshot only; never record raw OS messages, URLs or user paths.
    const dest=path.join(profile,'last-update-error.json'),temp=dest+'.'+randomUUID();
    try{
      fs.writeFileSync(temp,JSON.stringify({at:Date.now(),from:version,to:target,stage,code}),{flag:'wx',mode:0o600});
      fs.renameSync(temp,dest);
    }catch{try{fs.unlinkSync(temp);}catch{}}
    return reason+'（'+stage+'），已保留原版本。';
  }
  const last=installer?.takeResult?.({profile,version});
  if(last?.ok===false){
    message=last.failure?report(last.failure,last.version,'INSTALL'):'上次更新未完成，已保留原版本。请重新检查。';
    phase='error';checkedAt=0;
  }
  function save(){
    const temp=cache+'.'+randomUUID()+'.tmp';
    try{
      fs.writeFileSync(temp,JSON.stringify({network:1,local:version,checkedAt,snooze,doc:offer?.doc}),{flag:'wx',mode:0o600});
      fs.renameSync(temp,cache);
    }catch{try{fs.unlinkSync(temp);}catch{/* Keep the in-memory decision. */}}
  }
  function visible(){
    const w=widget();
    return w&&!w.isDestroyed()&&w.isVisible()&&!w.isMinimized();
  }
  function state(){
    const fallback=!offer?'':!offer.doc?warning:!supported?'请通过发布页手动更新此安装位置。':'';
    return {current:version,version:offer?.version||'',available:!!offer,required:required(),
      notes:offer?.notes||'',phase,progress,message:message||fallback,checkedAt,show,
      canInstall:!!offer?.doc&&supported&&!offline};
  }
  function emit(){const s=state();if(!stopped)onChange(s);return s;}
  function schedule(retry=false){
    clearTimeout(timer);
    if(stopped||offline||!started||transfer)return;
    const remain=checkedAt<=Date.now()?checkedAt+interval-Date.now():0;
    const delay=retry?15*60000:Math.max(10000,remain);
    const fire=()=>{
      if(stopped)return;
      if(!visible()){timer=setTimeout(fire,60000);timer.unref?.();return;}
      void run(false);
    };
    timer=setTimeout(fire,delay);timer.unref?.();
  }
  function setEnabled(value){
    // The switch controls optional prompts. A required major version must
    // still be discovered even when optional reminders are turned off.
    enabled=value===true;
    if(!started){started=true;schedule();}
    if(!enabled&&!required()&&show&&!transfer){show=false;emit();}
  }
  async function checkFeed(task){
    const signal=AbortSignal.any([task.abort.signal,AbortSignal.timeout(45000)]);
    task.stage='获取更新清单';
    const direct=await latestSigned(fetchImpl,signal,publicKey,platform);
    signal.throwIfAborted();
    let next;
    if(direct){
      next=compare(direct.version,version)>0?direct:null;
    }else{
      task.stage='连接 GitHub ';
      next=candidate(await latest(fetchImpl,signal),version,platform);
      if(next?.proof){
        task.stage='获取更新清单';
        next=await signed(fetchImpl,next,signal,publicKey,platform);
      }
    }
    signal.throwIfAborted();
    if(stopped||pending!==task)return;
    if(offer?.doc&&(!next?.doc||compare(next.version,offer.version)<0))
      throw Error('Stale or unsigned replacement');
    offer=next;checkedAt=Date.now();
    phase=offer?'available':'current';
    message=offer?'':'已是最新版本。';
    show=!!offer&&(required()||(!task.manual&&enabled&&snooze!==offer.version&&visible()));
    if(snooze!==offer?.version)snooze='';
    save();
  }
  function run(manual){
    if(stopped||transfer)return Promise.resolve(state());
    if(offline){message='当前环境不检查更新。';return Promise.resolve(emit());}
    if(pending){if(manual)pending.manual=true;return pending.promise;}
    if(manual){
      const age=Date.now()-lastManual;
      if(age>=0&&age<3000)return Promise.resolve(state());
      lastManual=Date.now();
    }
    clearTimeout(timer);
    const task=pending={manual,abort:new AbortController()};
    phase='checking';message='正在检查更新…';progress=0;
    task.promise=checkFeed(task).catch(err=>{
      if(stopped||pending!==task)return;
      phase='error';message=networkMessage(err,task.stage)||
        (err.message==='Signature mismatch'?'更新签名验证失败，已停止更新。':'版本信息或文件校验未通过，请稍后重试。');
    }).then(()=>{
      if(stopped||pending!==task)return state();
      pending=null;schedule(phase==='error');return emit();
    });
    emit();
    return task.promise;
  }
  async function openRelease(){
    try{await shell.openExternal(offer?page(offer.version):repo+'latest');}
    catch{message='无法打开 GitHub 发布页，请检查默认浏览器。';}
    return emit();
  }
  function cancel(){
    if(required()||phase==='installing'||stopped)return state();
    if(pending){pending.abort.abort();pending=null;}
    if(transfer)transfer.abort.abort();
    show=false;progress=0;
    if(offer){snooze=offer.version;phase='cancelled';message='已取消，继续使用当前版本。';save();}
    else{phase='idle';message='';}
    if(!transfer)schedule();
    return emit();
  }
  async function apply(task){
    const info=task.offer;
    const signal=AbortSignal.any([task.abort.signal,AbortSignal.timeout(30*60000)]);
    let file,step='PREFLIGHT';
    try{
      if(installer.preflight){
        await installer.preflight({...location,version});
        signal.throwIfAborted();
        phase='downloading';message='';emit();
      }
      step='DOWNLOAD';
      file=await download(fetchImpl,profile,info,signal,n=>{
        if(!signal.aborted&&!stopped&&progress!==n){progress=n;emit();}
      });
      signal.throwIfAborted();
      step='HELPER';
      // No path, digest or installation arguments are accepted from IPC.
      phase='installing';progress=100;message='校验通过，正在安装并重启 LAG Codex…';emit();
      await installer.handoff({...location,file,version:info.version,sha256:info.bin.sha256,size:info.bin.size,pid:process.pid,doc:info.doc});
      file=null; // The verified, ready helper owns the download now.
      quit();
    }catch(e){
      if(file)await discard(file);
      if(!stopped&&!task.abort.signal.aborted){
        phase='error';progress=0;
        message=step!=='DOWNLOAD'||Object.hasOwn(io,e.code)?report(e,info.version,step):
          networkMessage(e,'下载安装包')||'下载或校验失败，原版本已保留。请重试。';
      }
    }finally{
      transfer=null;if(phase!=='installing')schedule();
    }
    return emit();
  }
  function install(){
    if(transfer)return transfer.promise;
    if(pending||stopped||!visible()||!state().canInstall||phase==='installing')return Promise.resolve(state());
    const task=transfer={offer,abort:new AbortController()};
    phase=installer.preflight?'checking':'downloading';progress=0;
    message=installer.preflight?'正在检查安装位置和版本…':'';show=true;
    task.promise=apply(task);
    emit();return task.promise;
  }
  function stop(){
    stopped=true;clearTimeout(timer);pending?.abort.abort();
    if(phase!=='installing')transfer?.abort.abort();
  }
  return {setEnabled,check:()=>run(true),state,install,cancel,openRelease,locked,stop};
}
module.exports={createUpdates};
