'use strict';
const electron=require('electron');
const {app,ipcMain,BrowserWindow,dialog,shell,net}=electron;
const {systemFetch}=require('./update-network.cjs');
const {pathToFileURL}=require('node:url');
const {randomUUID}=require('node:crypto');
const path=require('node:path');
const fs=require('node:fs');
const {createRecords}=require('./records.cjs');
const {createOptions}=require('./options.cjs');
const {createLifecycle}=require('./lifecycle.cjs');
const {createIntegration}=require('./integration.cjs');
const {createDesk,todayKey}=require('./daily.cjs');
const archives=require('./archives.cjs');
const {readActivity,forWidget,readLiveTask}=require('./today.cjs');
const {createMini}=require('./mini-window.cjs');
const {createUpdates}=require('./updates.cjs');
const installer=require('./update-install.cjs');
const reportPath=path.join(__dirname,'report.html');
const reportURL=pathToFileURL(reportPath).href;
let report;

function wordFolder(preferred){
  if(preferred && fs.statSync(preferred,{throwIfNoEntry:false})?.isDirectory())return preferred;
  return process.platform==='win32'&&fs.existsSync('D:\\codex')?'D:\\codex':app.getPath('documents');
}
async function saveWord(parent,value,preferred){
  const folder=wordFolder(preferred);
  const dest=await dialog.showSaveDialog(parent,{title:'导出工作日报',
    defaultPath:path.join(folder,'LAG Codex 工作日报 '+value.date+'.docx'),
    filters:[{name:'Word 文档',extensions:['docx']}]});
  if(dest.canceled||!dest.filePath)return {ok:false,canceled:true,message:'已取消导出。'};
  const file=path.extname(dest.filePath)?dest.filePath:dest.filePath+'.docx';
  if(!path.isAbsolute(file)||path.extname(file).toLowerCase()!=='.docx'||/^[/\\]{2}/.test(file))
    return {ok:false,message:'请选择本机的 .docx 文件。'};
  const bytes=await require('./word.cjs').buildDocx(value);
  // Finish writing next to the destination before replacing an existing report.
  const temp=path.join(path.dirname(file),'.workday-'+randomUUID()+'.tmp');
  const handle=await fs.promises.open(temp,'wx',0o600);
  try{
    try{await handle.writeFile(bytes)}finally{await handle.close()}
    await fs.promises.rename(temp,file);
  }catch(e){
    await fs.promises.unlink(temp).catch(()=>{});
    throw e;
  }
  return {ok:true,message:'已导出 '+path.basename(file)};
}
function attach(stats,widget,geometry){
  if(process.platform==='darwin'){
    app.setAboutPanelOptions({
      applicationName:'LAG Codex',applicationVersion:app.getVersion(),
      copyright:'© 2026 saya-k · Based on Open Token Monitor and Token Monitor'
    });
  }
  const profile=app.getPath('userData');
  const options=createOptions(profile);
  const mini=createMini({widget,...geometry});
  const updates=createUpdates({profile,widget,version:app.getVersion(),installer,shell,
    fetchImpl:systemFetch(net),
    packaged:app.isPackaged,quit:()=>app.quit(),
    onChange(status){
      const w=widget();
      if(status.required||status.phase==='installing'){
        if(report&&!report.isDestroyed())report.close();
        if(w&&!w.isDestroyed()&&mini.active(w))mini.set(false);
      }
      if(w&&!w.isDestroyed()&&!w.webContents.isDestroyed())w.webContents.send('workday:update',status);
    }
  });
  const integration=createIntegration({profile,exe:process.execPath});
  const records=createRecords({file:path.join(profile,'workday.sqlite3')});
  const desk=createDesk({readDay:records.readDay,readCalendar:records.readCalendar,
    stats:()=>({...stats(),archiveCount:archives.daily})});
  let pending,last,lastAt=0,timer,stopped=false,observationError=false;
  const life=createLifecycle({app,widget,initialize:options.initialize,getPreferences:options.read,onChange:()=>schedule(true)});
  function schedule(now){
    clearInterval(timer);
    if(stopped||updates.locked()||!life.active())return;
    if(now)void archives.warm();
    const {refreshSeconds,recording}=options.read();
    if(!recording)return;
    if(now)void sample();
    timer=setInterval(()=>void sample(),1000*refreshSeconds);
    timer.unref();
  }
  async function sample(){
    if(updates.locked())return null;
    if(stopped||!life.active())return last?.date===todayKey()?last:null;
    if(pending)return pending;
    if(last?.date===todayKey() && Date.now()-lastAt<1200)return last;
    pending=readActivity().then(live=>{
      if(stopped||updates.locked()||!life.active())return null;
      lastAt=Date.now();
      last=forWidget(live);
      if(options.read().recording){
        try{observationError=!records.observe(live).ok;}
        catch{observationError=true;}
      }
      return last;
    }).catch(()=>{observationError=true;return null;}).finally(()=>{pending=null;});
    return pending;
  }
  function preferences(error){
    const saved=options.read();
    const status=records.status();
    return {...saved,version:app.getVersion(),folder:wordFolder(saved.folder),
      autoStart:life.autoStart(),loginNotice:followTask.notice()||life.loginNotice(),status:{...status,lastAt,active:life.active(),
        available:status.available&&!observationError,integration:integration.status()},
      ...(error?{error}:{})};
  }
  async function update(patch,folder=false){
    try{
      const before=options.read();
      const apply=['followCodex','autoStart','closeToTray'].some(k=>Object.hasOwn(patch||{},k));
      const after=await options.update(patch,apply?(next,prev)=>life.apply(next,prev):null,folder,life.autoStart);
      if(before.followCodex!==after.followCodex)await followTask.sync(after.followCodex);
      if(before.autoUpdate!==after.autoUpdate)updates.setEnabled(after.autoUpdate);
      if(before.recording!==after.recording) {lastAt=0;observationError=false;}
      schedule(after.recording&&!before.recording);
      return preferences();
    }catch(e){return preferences(/^[\u4e00-\u9fff]/.test(e.message)?e.message:'未能保存设置，请重试。');}
  }
  function fromWidget(ev){
    const win=widget();
    return win&&!win.isDestroyed()&&ev.sender===win.webContents&&ev.senderFrame===ev.sender.mainFrame;
  }
  ipcMain.handle('workday:today',async ev=>{
    if(!fromWidget(ev))throw Error('unsupported sender');
    return await sample() || {date:todayKey(),projects:[],models:[],total:0,incomplete:true};
  });
  function action(key,fn,whileLocked=false){
    ipcMain.handle('workday:'+key,async(ev,value)=>{
      if(!fromWidget(ev))throw Error('unsupported sender');
      if(!whileLocked&&updates.locked())return false;
      return fn(value,ev);
    });
  }
  let stopCompany=()=>{};
  if(process.platform==='win32'&&require('./company/setup.cjs').isEnterprise(app)){
    const {installCompanyBridge}=require('./company-bridge.cjs');
    const {connectElectronCompany}=require('./company/connector.cjs');
    stopCompany=installCompanyBridge({electron,widget,action,connect:connectElectronCompany});
  }
  action('preferences',()=>preferences(),true);
  action('get-update',()=>updates.state(),true);
  action('check-updates',()=>updates.check(),true);
  action('install-update',()=>updates.install(),true);
  action('cancel-update',()=>updates.cancel(),true);
  action('open-release',()=>updates.openRelease(),true);
  action('quit-for-update',()=>{
    const status=updates.state();
    if(status.required&&status.phase!=='installing')app.quit();
    return status;
  },true);
  action('mini',enabled=>mini.set(updates.locked()?false:enabled),true);
  action('mini-data',async()=>{
    if(!mini.active(widget())||!life.active())return null;
    if(Date.now()-lastAt>=options.read().refreshSeconds*1000)void sample();
    const task=await readLiveTask();
    if(!mini.active(widget())||!life.active())return null;
    return {task,quota:last?.quota,prior:archives.lastQuota()};
  });
  action('update-preferences',patch=>update(patch));
  action('choose-folder',async()=>{
    const {canceled,filePaths}=await dialog.showOpenDialog(widget(),{title:'选择 Word 默认保存位置',
      defaultPath:wordFolder(options.read().folder),properties:['openDirectory','createDirectory']});
    if(canceled||!filePaths.length)return preferences();
    return update({folder:filePaths[0]},true);
  });
  action('integration',async()=>{
    const state=integration.status();
    if(!['off','linked'].includes(state))return preferences('保留现有 Codex 规则，不作修改。');
    const adding=state==='off';
    const response=await dialog.showMessageBox(widget(),{type:'question',
      message:adding?'启用 Codex 详细工作记录？':'撤销工作版的 Codex 记录接入？',
      detail:adding?'将向本机 Codex 用户目录添加一个记录技能，并备份、追加一段 AGENTS.md 规则。新对话可在本机登记目标、结果、验证和下一步。此操作不会开启上报或发送邮件。可在此处撤销。已单独加入公司统计的设备会同步工作标题，请勿在标题中写入敏感信息。':
        '仅移除工作版添加的规则和技能，保留本机历史记录和其他规则。',
      buttons:[adding?'确认启用':'撤销接入','取消'],defaultId:1,cancelId:1});
    if(response.response!==0)return preferences();
    try{integration.change(state);return preferences();}
    catch{return preferences('接入未完成，请检查本机 Codex 目录权限或规则冲突。');}
  });
  ipcMain.handle('workday:model-history',async ev=>{
    if(!fromWidget(ev))throw Error('unsupported sender');
    if(updates.locked()||!life.active())return {days:[],quota:null};
    const days=await archives.modelHistory();
    return {days,quota:archives.lastQuota()};
  });
  ipcMain.handle('workday:open',async ev=>{
    if(!fromWidget(ev)||updates.locked())return false;
    if(report&&!report.isDestroyed()){
      if(report.isMinimized())report.restore();
      report.show();report.focus();return true;
    }
    const win=report=new BrowserWindow({width:914,height:746,minWidth:720,minHeight:580,
      backgroundColor:'#182526',autoHideMenuBar:true,show:false,title:'工作日报 · LAG Codex',
      icon:path.join(__dirname,'../assets',process.platform==='win32'?'icon.ico':'icon.png'),
      webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,preload:path.join(__dirname,'preload.cjs')}});
    win.setMenu(null);
    win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    win.webContents.on('will-navigate',ev=>ev.preventDefault());
    win.once('closed',()=>{if(win===report)report=null});
    win.once('ready-to-show',()=>{if(!win.isDestroyed()){win.show();win.focus()}});
    await win.loadFile(reportPath);return true;
  });
  function register(name,fn){
    ipcMain.handle('workday:'+name,async(ev,d,r)=>{
      if(updates.locked())return {ok:false,message:'请先完成更新。'};
      if(!report||report.isDestroyed()||ev.sender!==report.webContents||
        ev.senderFrame!==report.webContents.mainFrame||ev.senderFrame.url!==reportURL)throw Error('unsupported sender');
      try{return await fn(d,r)}catch(e){
        if(name==='read')throw Error('无法读取工作日报',{cause:e});
        return {ok:false,message:e.message==='stale'?'日报已过期，请刷新后再导出。':
          e.message==='empty'?'当天没有可导出的工作记录。':'无法保存，请关闭已打开的文档或更换保存位置。'};
      }
    });
  }
  register('read',async date=>{
    if(date&&date!==todayKey())await archives.warm();
    const live=!date||date===todayKey()?await sample():null;
    return desk.read(date,live);
  });
  register('append',input=>{
    if(!input||typeof input!=='object')return {ok:false,message:'请检查记录内容。'};
    const {date,project,title,stage,result,verification,next_action,work_id}=input;
    return records.append({date,project,title,stage,result,verification,next_action,work_id});
  });
  register('export',(date,revision)=>saveWord(report,desk.lookup(date,revision),options.read().folder));
  // The upstream quit handler exits synchronously. Flush our records first.
  app.prependOnceListener('before-quit',()=>{stopped=true;clearInterval(timer);stopCompany();updates.stop();life.stop();records.close();});
  function ready(_event,contents){
    contents.once('did-finish-load',()=>{
      if(widget()?.webContents!==contents)return;
      app.off('web-contents-created',ready);
      installer.acknowledge({profile,version:app.getVersion()});
    });
  }
  app.on('web-contents-created',ready);
  life.start();
  const followTask = require('./follow-task.cjs').createFollowTask(app);
  void followTask.sync(options.read().followCodex);
  if (followTask.supported) {
    require('./follow-exit.cjs').attachCodexFollowExit({
      app, BrowserWindow, widget, options, updates, canExit: followTask.ready,
      hasWork: () => !!(stopped || pending || (report && !report.isDestroyed()))
    });
  }
  schedule(true);
  updates.setEnabled(options.read().autoUpdate);
  return {...life,mini};
}
module.exports={attach};
