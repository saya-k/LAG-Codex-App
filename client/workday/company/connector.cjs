'use strict';
// All employee credentials stay in the main process. The widget can neither
// choose a host nor supply a snapshot or a bearer credential.
const fs=require('node:fs'),path=require('node:path');
const {randomUUID,randomBytes}=require('node:crypto');
const {createReporter}=require('./reporter.cjs');
const SITE='https://stats.yzclab.cn';
// Change this binding if the recipient, channel, disclosure or data scope changes.
const SCOPE='lag:optin-review-v1:'+SITE+':device+codex-daily+titles:30:v1';
const valid=g=>typeof g?.token==='string'&&/^[0-9a-f]{64}$/.test(g.token)&&
  typeof g.id==='string'&&/^[a-f0-9-]{36}$/.test(g.id);
const failure=code=>Object.assign(Error('Company request failed'),{code});
function postWith(net){
  return async(action,payload,token,signal=AbortSignal.timeout(12000))=>{
    if(!['register','claim','withdraw','ingest','disconnect'].includes(action)||typeof token!=='string'||!/^[a-f0-9]{64}$/.test(token))throw failure('invalid');
    signal.throwIfAborted();
    const body=Buffer.from(JSON.stringify(payload),'utf8');
    if(body.length>524288)throw failure('limit');
    return new Promise((resolve,reject)=>{
      const req=net.request({url:SITE+'/lag/v1/'+action,method:'POST',partition:'lag-company-optin-v1',
        redirect:'manual',credentials:'omit',cache:'no-store',useSessionCookies:false});
      const cancel=()=>fail('timeout');
      const timer=setTimeout(cancel,15000);
      let finished=false;
      function done(){
        finished=true;clearTimeout(timer);signal.removeEventListener('abort',cancel);
      }
      function fail(code){
        if(finished)return;
        done();reject(failure(code));
        try{req.abort()}catch{}
      }
      signal.addEventListener('abort',cancel,{once:true});
      req.on('redirect',()=>fail('redirect'));
      req.on('error',()=>fail('transport'));
      req.on('login',(_info,reply)=>{reply();fail('proxy')});
      req.on('response',res=>{
        if(finished)return;
        const chunks=[];let size=0;
        res.on('error',()=>fail('transport'));res.on('aborted',()=>fail('transport'));
        res.on('data',c=>{
          if(finished)return;
          if((size+=c.length)>8192)return fail('size');
          chunks.push(Buffer.from(c));
        });
        res.on('end',()=>{
          if(finished)return;
          try{
            const r=JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if(res.statusCode===429)return fail('RATE');if(res.statusCode===401&&r.code==='AUTH')return fail('REVOKED');
            if(res.statusCode!==200||r.ok!==true)return fail(r.code==='DUPLICATE'?'DUPLICATE':'rejected');
            done();resolve(r.data);
          }catch{fail('transport')}
        });
      });
      try{
        req.setHeader('Content-Type','application/json');
        req.setHeader('Accept','application/json');
        if(token)req.setHeader('Authorization','Bearer '+token);
        req.write(body);req.end();
      }catch{fail('transport')}
    });
  };
}


const ended=new Set(['stopped','rejected','revoked']);
const labelPattern=/^[^\x00-\x1f\x7f\\/]{1,120}$/u;
function check(record){
  if(record?.scope!==SCOPE)throw failure('scope');
  if(ended.has(record.phase))return record;
  if(record.optedIn!==true||!Number.isSafeInteger(record.consentAt)||record.consentAt<=0)throw failure('consent');
  if(record.phase==='pending'&&valid(record)&&typeof record.label==='string'&&labelPattern.test(record.label))return record;
  if(record.phase==='connected'&&typeof record.label==='string'&&labelPattern.test(record.label)&&
    typeof record.paused==='boolean'&&valid(record.grant)&&record.grant.details===true&&record.grant.endpoint===SITE)return record;
  throw failure('invalid');
}
function makeVault(profile,storage){
  const file=path.join(profile,'lag-company-optin-v1.bin');
  function ready(){
    if(!storage.isEncryptionAvailable()||storage.getSelectedStorageBackend?.()==='basic_text')throw failure('storage');
  }
  return {
    // Inspect existence only. Never decrypt, migrate or replace the earlier enterprise vault.
    hasLegacy(){return fs.existsSync(path.join(profile,'lag-company-v1.bin'))},
    read(){
      if(!fs.existsSync(file))return null;
      ready();const st=fs.lstatSync(file);
      if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16384)throw failure('storage');
      return check(JSON.parse(storage.decryptString(fs.readFileSync(file))));
    },
    write(record){
      ready();check(record);
      const box=storage.encryptString(JSON.stringify(record));
      const tmp=file+'.'+randomUUID();
      try{
        fs.writeFileSync(tmp,box,{mode:0o600,flag:'wx',flush:true});
        fs.renameSync(tmp,file);
      }finally{fs.rmSync(tmp,{force:true})}
    }
  };
}
function createConnector({reader,vault,post,managed=false,clock=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}){
  let grant=null,registration=null,phase='local',paused=false,stopped=false,started=false;
  let op=null,timer=null,issue='',counter=0;
  let consentAt=null,label='',recheck=false;
  const authorized=()=>managed===true&&!stopped&&Number.isSafeInteger(consentAt)&&consentAt>0;
  function cancel(){
    if(timer!==null)clearTimer(timer);
    timer=null;
    const x=op;op=null;x?.controller.abort();
  }
  function terminal(next){
    cancel();registration=null;grant=null;consentAt=null;label='';recheck=false;paused=false;phase=next;issue='';
    try{vault.write({scope:SCOPE,phase})}
    catch{issue='已停止，但本机存储异常，请管理员核实撤销状态。'}
  }
  function load(){
    if(managed!==true)return null;
    const state=vault.read();
    if(!state){
      if(vault.hasLegacy?.())issue='检测到旧版企业记录，未沿用旧授权。如需接入，请联系管理员核对旧设备后重新申请。';
      return null;
    }
    check(state);
    if(ended.has(state.phase)){
      phase=state.phase;
      return null;
    }
    consentAt=state.consentAt;label=state.label;
    if(state.phase==='pending'){registration=state;phase='pending';return null}
    recheck=true;
    paused=state.paused;phase='connected';grant=state.grant;return grant;
  }
  function save(value){
    if(!value){terminal('revoked');return}
    if(!authorized())throw failure('consent');
    vault.write(check({scope:SCOPE,phase:'connected',grant:value,paused,optedIn:true,consentAt,label}));
    phase='connected';grant=value;registration=null;issue='';
  }
  const report=createReporter({
    clock,setTimer,clearTimer,load,save,
    // A restored or resumed grant might have been revoked while offline.
    // Reconfirm its status before consulting any local usage history.
    reader:{async read(span,details,fromDate,signal){
      if(!authorized()||paused||!grant||!details)throw failure('scope');
      if(recheck){
        const {id,token}=grant;
        const result=await post('register',{id,label},token,signal);
        signal.throwIfAborted();
        if(result?.id!==id)throw failure('id');
        if(result.state==='revoked'||result.state==='rejected')throw failure('REVOKED');
        if(result.state!=='approved')throw failure('state');
        const identity=reader.identity(true);
        if(identity.device!==label||identity.details!==true)throw failure('rename');
        const claimed=await post('claim',{id,identity},token,signal);
        signal.throwIfAborted();
        if(claimed?.id!==id)throw failure('claim');
        recheck=false;
      }
      return reader.read(span,details,fromDate,signal);
    }},
    enabled:()=>authorized()&&!paused&&phase==='connected',
    send(config,snapshot,signal){
      if(!authorized()||config.endpoint!==SITE||config.details!==true||!valid(config)||snapshot.identity.device!==label||snapshot.identity.details!==true)throw failure('scope');
      return post('ingest',snapshot,config.token,signal);
    }
  });
  function status(){
    const s=report.status(),connected=s.paired&&!!grant&&phase==='connected';
    return {connected,phase:connected&&s.error&&!paused?'offline':phase,
      deviceRef:(grant?.id||registration?.id||'').slice(0,8).toUpperCase(),
      paused:connected&&paused,includeTitles:connected&&s.details,
      lastSuccessAt:s.lastSuccess?new Date(s.lastSuccess).toISOString():'',issue:issue||s.error};
  }
  function plan(ms){
    if(stopped||!registration||ended.has(phase)||grant)return;
    timer=setTimer(()=>{timer=null;void poll()},ms);timer?.unref?.();
  }
  function active(job){return op===job&&!stopped&&registration}
  async function step(job){
    const {id,label,token}=registration;
    const signal=job.controller.signal;
    // Before admin approval the only device information is a cleaned
    // hostname and the random request ID. No Codex reader or userInfo call.
    const result=await post('register',{id,label},token,signal);
    if(!active(job))return;
    if(result?.id!==id)throw failure('id');
    if(result.state==='rejected'||result.state==='revoked'){terminal(result.state);return}
    if(result.state==='pending'){phase='pending';issue='';return}
    if(result.state!=='approved')throw failure('state');
    const identity=reader.identity(true);
    if(identity.device!==label||identity.details!==true)throw failure('rename');
    const claim=await post('claim',{id,identity},token,signal);
    if(!active(job))return;
    if(claim?.id!==id)throw failure('claim');
    report.bind({id,token,details:true,endpoint:SITE});
  }
  function poll(){
    if(op)return op.promise;
    if(!registration||!authorized())return Promise.resolve(status());
    if(timer!==null)clearTimer(timer);timer=null;
    const job=op={controller:new AbortController()};
    job.promise=Promise.resolve().then(()=>{if(active(job))return step(job)}).catch(err=>{
      if(!active(job))return;
      if(err.code==='REVOKED'){terminal('revoked');return}
      if(err.code==='RATE')counter=Math.max(counter,20);
      phase='offline';
      issue=err.code==='DUPLICATE'?'存在同名设备，请管理员核对。':err.code==='rename'?'设备名已变更，请退出后重新申请。':'尚未确认接入，等待重试。未上传用量。';
    }).then(()=>{
      if(op===job){
        op=null;counter++;
        plan(counter<20?15000:counter<60?60000:300000);
      }
      return status();
    });
    return job.promise;
  }
  function start(){
    if(stopped||started||managed!==true)return status();
    started=true;
    if(report.status().error){phase='offline';issue='无法读取设备授权，已停止上报。';return status()}
    if(registration)void poll();
    if(grant&&!paused)report.start();
    return status();
  }
  function pause(value){
    if(typeof value!=='boolean'||stopped||!grant||!status().connected)throw failure('state');
    if(value){
      paused=true;recheck=true;report.stop();
      try{save(grant)}catch(e){report.unbind();throw e}
    }else{
      try{paused=false;save(grant)}catch(e){paused=true;throw e}
      report.start();
    }
    return status();
  }
  async function disconnect(){
    if(!authorized()||(!grant&&!registration))return false;
    const old=grant||registration,waiting=!!registration;
    cancel();report.stop();if(grant)report.unbind();
    terminal('stopped');
    if(old)try{
      await post(waiting?'withdraw':'disconnect',waiting?{id:old.id}:{},old.token,AbortSignal.timeout(5500));
    }catch(e){if(e.code!=='REVOKED')issue='本机已退出，请管理员在后台核对并移除设备。'}
    return status();
  }
  function requestEnrollment(){
    if(!started||stopped||!managed||registration||grant||op||report.status().error||
        !['local','stopped'].includes(phase))return false;
    try {
      const entry=check({scope:SCOPE,phase:'pending',optedIn:true,consentAt:clock(),
        id:randomUUID(),token:randomBytes(32).toString('hex'),label:reader.deviceLabel()});
      vault.write(entry);
      consentAt=entry.consentAt;label=entry.label;registration=entry;phase='pending';issue='';counter=0;
    }catch{issue='未能安全保存设备申请，未连接。';return false;}
    void poll();
    return true;
  }
  return {requestEnrollment,start,stop(){stopped=true;cancel();report.stop()},pause,disconnect,status,
    sync:async()=>{if(registration)await poll();return grant?report.sync():status()}};
}
function connectElectronCompany({app,net,safeStorage}){
  const profile=app.getPath('userData');
  let adapter;
  const reader=()=>adapter??=require('./reader.cjs').createReader({profile,version:app.getVersion()});
  const managed=require('./setup.cjs').isEnterprise(app);
  return createConnector({vault:makeVault(profile,safeStorage),post:postWith(net),managed,
    reader:{deviceLabel:()=>require('./reader.cjs').deviceLabel(),identity:(...args)=>reader().identity(...args),read:(...args)=>reader().read(...args)}});
}
module.exports={connectElectronCompany,createConnector,postWith,makeVault};
