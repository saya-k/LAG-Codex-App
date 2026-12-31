'use strict';
// Main process only. The widget never receives a device credential, an admin
// password, a transport error, or an operation that accepts an external URL.
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const widgetURL=pathToFileURL(path.join(__dirname,'../src/electron/renderer/index.html')).href;
const site='https://stats.yzclab.cn/';
const phases=new Set(['local','pending','connected','rejected','revoked','offline','stopped']);
function publicStatus(raw){
  if(typeof raw?.connected!=='boolean')return false;
  const phase=raw.phase??(raw.connected?'connected':'local');
  if(!phases.has(phase)||phase==='connected'&&!raw.connected)return false;
  const connected=raw.connected&&(phase==='connected'||phase==='offline');
  const waiting=phase==='pending'||phase==='offline'&&!connected;
  // Pass only the short, display-only comparison identifier to the widget.
  const ref=typeof raw.deviceRef==='string'?raw.deviceRef:'';
  const deviceRef=waiting&&/^[a-f0-9]{8}(?:-|$)/i.test(ref)?ref.slice(0,8).toUpperCase():'';
  const success=connected&&typeof raw.lastSuccessAt==='string'&&Number.isFinite(Date.parse(raw.lastSuccessAt));
  return {phase,deviceRef,connected,paused:connected&&raw.paused===true,
    includeTitles:connected&&raw.includeTitles===true,lastSuccessAt:success?new Date(raw.lastSuccessAt).toISOString():'',
    // The service supplies a local diagnostic, never a raw transport response.
    issue:typeof raw.issue==='string'?raw.issue.slice(0,180):''};
}

function installCompanyBridge({electron,widget,action,connect}){
  let service,stopped=false,busy=false;
  const ready=(async()=>{
    try{
      service=connect(electron);
      await service.start();
      return true;
    }catch{return false;}
  })();
  function register(name,run){
    // action() already restricts IPC to the main frame of the current widget.
    // Keep the document check independent of the launch-time window options.
    action('company-'+name,async(value,event)=>{
      if(event.senderFrame.url.split(/[?#]/,1)[0]!==widgetURL)throw Error('unsupported sender');
      try{
        if(!await ready)return false;
        if(stopped)return false;
        return await run(value);
      }catch{return false;}
    });
  }
  register('status',async()=>publicStatus(await service.status()));
  // The renderer may ask for a dialog, never grant consent or pass a destination.
  register('request',async value=>{
    if(busy||value!==undefined)return false;
    busy=true;
    try{
      const state=publicStatus(await service.status());
      const parent=widget();
      if(stopped||!parent||parent.isDestroyed()||!state||state.connected||
          !['local','stopped'].includes(state.phase))return false;
      const {response}=await electron.dialog.showMessageBox(parent,{
        type:'question',title:'LAG Codex · 公司接入',
        message:'是否申请加入公司用量看板？仅限获授权的工作设备。',
        detail:[
          '仅在本机使用无需申请。旧版企业授权不会沿用，如此前已接入请先联系管理员核对旧设备。',
          '申请会向 stats.yzclab.cn 发送设备名、随机标识和申请凭据。',
          '管理员核准后，设备名、系统用户名、系统和软件版本、每日 Codex 用量、项目名、对话及工作标题将每 5 分钟同步给公司管理员。标题可能含有敏感信息，不上传正文、文件或密码。',
          '从本次获批并接入当天零点（北京时间）起统计，包括当日先前记录。保留最近 30 天。可在设置暂停或退出，恢复时会补报。退出不自动清除已提交的记录。',
          '未获公司授权或无法确认标题可分享，请选「仅本机使用」。'
        ].join('\n\n'),
        buttons:['仅本机使用','同意并申请'],defaultId:0,cancelId:0,noLink:true
      });
      if(stopped||parent!==widget()||parent.isDestroyed()||response!==1)return null;
      return service.requestEnrollment();
    }finally{busy=false;}
  });
  async function change(perform,confirm,allowPending=false){
    if(busy)return false;
    busy=true;
    try{
      const state=publicStatus(await service.status());
      if(stopped||!state||(!state.connected&&!(allowPending&&['pending','offline'].includes(state.phase))))return false;
      if(confirm){
        const parent=widget();
        const {response}=await electron.dialog.showMessageBox(parent,{
          type:'question',message:confirm.message,detail:confirm.detail,
          buttons:[confirm.label,'取消'],cancelId:1,defaultId:1
        });
        if(stopped||widget()!==parent||parent.isDestroyed()||response!==0)return null;
      }
      return await perform()!==false;
    }finally{busy=false;}
  }
  register('pause',paused=>{
    if(typeof paused!=='boolean')return false;
    return change(()=>service.pause(paused),paused?null:{
      message:'恢复公司自动上报？',label:'恢复上报',
      detail:'将继续向 '+site+' 发送用量和标题，并补报暂停期间的记录（不早于批准后首次接入当天，最多 30 天）。'
    });
  });
  register('disconnect',value=>value===undefined&&change(()=>service.disconnect(),{
    message:'退出公司上报？',label:'确认退出',
    detail:'取消待审申请，或停止向 '+site+' 上报。退出后不再自动申请，本机工作记录保留。如需重新加入，可在设置中主动申请并等待审批。'
  },true));
  return ()=>{
    stopped=true;
    try{Promise.resolve(service?.stop()).catch(()=>{});}catch{/* Keep local shutdown independent. */}
  };
}
module.exports={installCompanyBridge};
