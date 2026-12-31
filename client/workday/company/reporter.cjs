'use strict';

// One encrypted binding and one acknowledgement cursor, not a separate
// plaintext queue of employee activity. Recover missed days from the same
// local source as LAG on the next attempt (rolling 30 Beijing days).
const {day,iso}=require('../archives.cjs');
const {parseDay}=require('../facts.cjs');
const INTERVAL=300000,RETRY=30000;
const localDay=date=>day(parseDay(date));

function binding(input,now,restore) {
  const {id,token,endpoint,details}=input||{};
  if(typeof id!=='string'||!id||typeof token!=='string'||!token||typeof details!=='boolean'||
     typeof endpoint!=='string'||endpoint.length>512)throw Error('Invalid pairing');
  const url=new URL(endpoint);
  if(url.protocol!=='https:'||url.username||url.password||url.href!==url.origin+'/')throw Error('Invalid server');
  // Never restore a binding with missing dates, or silently turn on titles.
  const enrolled=restore?localDay(input.fromDate):Math.max(day(now),input.fromDate?localDay(input.fromDate):day(now));
  const lastSuccess=restore?input.lastSuccess:0;
  if(!Number.isSafeInteger(lastSuccess)||lastSuccess<0)throw Error('Invalid cursor');
  return {id,token,endpoint:url.origin,details,fromDate:iso(enrolled),lastSuccess};
}

function createReporter({reader,load,save,send,enabled,clock=Date.now,setTimer=setTimeout,clearTimer=clearTimeout}) {
  let current=null,running=false,inFlight=null,timer=null,error='',failures=0;
  try{
    const saved=load();
    if(saved!=null)current=binding(saved,clock(),true);
  }catch{error='无法读取安全配对信息，自动上报已停用。'}
  function allowed(){
    try{return running&&enabled()===true}catch{return false}
  }
  function status(){
    return {paired:Boolean(current),endpoint:current?.endpoint||'',details:current?.details===true,
      fromDate:current?.fromDate||'',lastSuccess:current?.lastSuccess||0,
      pending:Boolean(current&&(inFlight||!current.lastSuccess||error||day(current.lastSuccess)<day(clock()))),
      busy:Boolean(inFlight),error,paused:Boolean(current&&!allowed())};
  }
  function clear(){
    if(timer!==null)clearTimer(timer);
    timer=null;
  }
  function cancel(){
    clear();
    const old=inFlight;
    inFlight=null;
    old?.controller.abort();
    failures=0;
  }
  function plan(ms){
    clear();
    if(!running||!current)return;
    timer=setTimer(()=>{timer=null;void sync()},ms);
    timer?.unref?.();
  }
  function start(){
    if(!running){running=true;void sync()}
    return status();
  }
  function stop(){
    running=false;
    cancel();
  }
  function bind(config){
    if(current)throw Error('请先解除现有配对。');
    const next=binding(config,clock(),false);
    // Only called by the confirmed pairing action. Failure to persist the
    // protected grant must leave reporting off, even in the current process.
    save(next);
    current=next;
    failures=0;error='';
    running=true;
    void sync();
    return status();
  }
  function unbind(){
    current=null;
    cancel();
    error='';
    try{save(null)}
    catch{error='已停止上报，但安全存储清理失败，请再次解除配对。';throw Error(error)}
    return status();
  }
  async function deliver(op,config){
    if(op!==inFlight||!allowed())return;
    const now=day(clock()),first=localDay(config.fromDate);
    const last=config.lastSuccess?Math.max(first,day(config.lastSuccess)):first;
    // Include the last successful day after midnight: the final interval
    // before exit or network loss may not have reached the company server.
    const span=Math.min(30,now-last+1);
    if(span<1)throw Error('Check clock');
    const signal=op.controller.signal;
    const snapshot=await reader.read(span,config.details,config.fromDate,signal);
    if(op!==inFlight||!allowed())return;
    if(snapshot.identity.details!==config.details||!snapshot.days.length||
       snapshot.days.some(d=>localDay(d.date)<first||localDay(d.date)>now||
         (!config.details&&(d.projects.length||d.chats||d.withJobs||d.gap))))throw Error('Scope mismatch');
    if(day(snapshot.at)!==now||day(clock())!==now||snapshot.at<=config.lastSuccess)throw Error('Clock changed');
    const result=await send(config,snapshot,signal);
    if(op!==inFlight)return;
    if(result?.ok!==true)throw Error('Not acknowledged');
    const next={...config,lastSuccess:snapshot.at};
    save(next);
    current=next;
    failures=0;error='';
  }
  function sync(){
    if(inFlight)return inFlight.promise;
    clear();
    if(!running||!current)return Promise.resolve(status());
    if(!allowed()){plan(RETRY);return Promise.resolve(status())}
    const config=current,op={controller:new AbortController()};
    inFlight=op;
    op.promise=Promise.resolve().then(()=>deliver(op,config)).catch(e=>{
      if(op!==inFlight)return;
      if(e?.code==='REVOKED'){
        try{unbind();error='公司已撤销此设备，自动上报已停止。'}
        catch{/* unbind() already disabled reporting and set a safe error. */}
        return;
      }
      failures=Math.min(failures+1,5);
      // Neither server error bodies nor local file paths reach the widget.
      error='尚未收到同步确认，将自动重试。';
    }).then(()=>{
      if(op===inFlight){
        inFlight=null;
        plan(!allowed()?RETRY:failures?Math.min(INTERVAL,RETRY*2**(failures-1)):INTERVAL);
      }
      return status();
    });
    return op.promise;
  }
  return {start,bind,unbind,sync,status,stop};
}
module.exports={createReporter};
