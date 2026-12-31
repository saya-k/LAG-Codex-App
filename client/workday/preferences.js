'use strict';

// Native settings still own window, font, glass and theme controls. Only
// workday-specific preferences use this bridge.
(() => {
  const labels = {
    quota:'Codex 额度',models:'模型与思考程度',projects:'项目与对话',
    activity:'活动',trend:'趋势'
  };
  const order = Object.keys(labels);
  function validateSelection(hidden) {
    return ['quota','models','projects'].some(id=>!hidden.includes(id))
      && ['quota','models','activity','trend'].some(id=>!hidden.includes(id));
  }
  function moveModule(current,id,delta) {
    const next=current.slice();
    const index=next.indexOf(id), to=index+delta;
    if (index>=0 && to>=0 && to<next.length) {
      [next[index],next[to]]=[next[to],next[index]];
    }
    return next;
  }
  function connection(mode) {
    const states={
      legacy:['沿用 Pw-Ai','已接入原有 Pw-Ai，保留现有规则和工作记录。'],
      conflict:['已有规则','检测到自定义规则，未覆盖。仍可手动登记成果。'],
      linked:['撤销接入','已接入本机 Codex。撤销会先请求确认。'],
      off:['接入 Codex','接入后由 Codex 记录详细成果。将先确认添加本机 Skill 和记录规则，无需另装软件。']
    };
    const [label,note]=Object.hasOwn(states,mode)?states[mode]:['暂不可用','未能检测本机 Codex 工作记录规则。'];
    return {label,note,disabled:mode!=='linked' && mode!=='off'};
  }
  function updateView(state) {
    const {phase,version,required=false}=state;
    const available=required||!!state.available;
    const downloading=phase==='downloading',installing=phase==='installing';
    const working=downloading||installing||phase==='checking';
    const percent=Math.min(100,Math.max(0,Math.round(Number(state.progress)||0)));
    return {
      available,required,working,downloading,installing,percent,
      badge:required?'必更':available?'NEW':'',
      label:available&&version?'新版本 '+version:'LAG Codex',
      canInstall:available&&!!state.canInstall&&!working,
      canCancel:!required&&!installing&&(available||phase==='checking'),
      prompt:required||installing||(available&&!!state.show)
    };
  }
  if (typeof module === 'object') {
    module.exports = {validateSelection, moveModule, connection, updateView};
    return;
  }
  const api=window.workday;
  const {document}=window;
  const get=id=>document.getElementById(id);
  const toggles={wdAutoStart:'autoStart',wdFollowCodex:'followCodex',wdCloseToTray:'closeToTray',wdRecording:'recording',wdAutoUpdate:'autoUpdate'};
  const editable=[...Object.keys(toggles),'wdRefreshSeconds','wdRestoreOrder','wdChooseFolder','wdIntegration'];
  const clock=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const sections=get('workdaySections');
  const cards=get('wdModules');
  // Offer a one-click setup on a new employee profile. No policy file or
  // skill is created unless the local user accepts the native dialog.
  const welcome=document.createElement('section');
  welcome.id='wdWelcome';
  welcome.hidden=true;
  const prompt=document.createElement('span');
  prompt.textContent='打开 Codex 后自动归集活动，接入可记录详细成果。';
  const connect=document.createElement('button'),later=document.createElement('button');
  connect.type=later.type='button';
  connect.textContent='接入 Codex';
  later.textContent='稍后';
  welcome.append(prompt,connect,later);
  get('homePanel').before(welcome);
  const hint='lag-workday-intro-v1';
  let dismissed=false;
  try{dismissed=localStorage.getItem(hint)==='seen';}catch{/* No storage required. */}
  function dismiss(){
    dismissed=true;welcome.hidden=true;
    try{localStorage.setItem(hint,'seen');}catch{/* This session only. */}
  }
  later.addEventListener('click',dismiss);
  connect.addEventListener('click',async()=>{
    if(busy||value?.status?.integration!=='off')return;
    await commit(null,'integration');
    if(value?.error)prompt.textContent=value.error;
    else dismiss();
  });
  const nodes=new Map();
  let value=null,busy=false,revision=0;
  function message(text,error=false) {
    const status=get('wdSettingsMessage');
    status.textContent=text||'本机设置';
    status.title=text||'';
    status.classList.toggle('error',error);
  }
  function moduleRow(id) {
    const row=document.createElement('div');
    row.className='wd-module-row settings-item';
    row.dataset.module=id;
    const label=document.createElement('label');
    label.className='checkbox-label settings-item-text';
    const title=document.createElement('span');
    title.className='settings-item-title';
    title.textContent=labels[id];
    const checkbox=document.createElement('input');
    checkbox.type='checkbox';
    checkbox.id='wdModule-'+id;
    checkbox.addEventListener('change',()=>{
      const hidden=value.order.filter(key=>!nodes.get(key).checkbox.checked);
      if (!validateSelection(hidden)) {
        checkbox.checked=true;
        message('今日和历史各需保留至少一项',true);
        return;
      }
      void commit({hidden});
    });
    label.append(title,checkbox);
    row.append(label);
    function arrow(step,text) {
      const btn=document.createElement('button');
      btn.type='button';
      btn.className='wd-move';
      btn.title=text+'「'+labels[id]+'」';
      btn.setAttribute('aria-label',btn.title);
      btn.textContent=step===-1?'↑':'↓';
      btn.addEventListener('click',()=>commit({order:moveModule(value.order,id,step)}));
      row.append(btn);
      return btn;
    }
    return {row,checkbox,up:arrow(-1,'上移'),down:arrow(1,'下移')};
  }
  for (const key of order) nodes.set(key,moduleRow(key));

  function render() {
    for (const id of editable) get(id).disabled=busy||!value;
    if (!value) return;
    const s=value.status||{};
    welcome.hidden=dismissed || !value.recording || !s.available || s.integration!=='off';
    connect.disabled=busy;
    for (const [id,key] of Object.entries(toggles)) get(id).checked=!!value[key];
    get('wdRefreshSeconds').value=String(value.refreshSeconds);
    get('wdVersion').textContent=(value.version||'—')+' · saya-k';
    get('updatesSettingsSummary').textContent=value.version||'—';
    get('generalSettingsSummary').textContent=[value.autoStart?'登录启动':'',value.followCodex?'跟随 Codex':'']
      .filter(Boolean).join(' · ') || (value.closeToTray?'关闭收起':'关闭退出');
    get('mainSettingsSummary').textContent=(value.order.length-value.hidden.length)+' / '+value.order.length+' 显示';
    const collection=s.active===false?'已暂停':s.available===false?'等待数据':value.refreshSeconds+' 秒';
    get('workdaySettingsSummary').textContent=collection+' · '+(value.recording?'记录开':'记录关');
    get('wdLastAt').textContent=s.lastAt>0 && Number.isFinite(s.lastAt)?clock.format(s.lastAt):'尚未采集';
    get('wdCount').textContent=Number.isSafeInteger(s.records)?'累计 '+s.records.toLocaleString('zh-CN')+' 条':'暂不可用';
    const link=connection(s.integration);
    get('wdIntegration').textContent=link.label;
    get('wdIntegration').disabled=busy || link.disabled;
    get('wdIntegrationNote').textContent=link.note;
    get('wdFolder').textContent=value.folder||'系统文档目录';
    get('wdFolder').title=value.folder||'';
    value.order.forEach((key,i)=>{
      const item=nodes.get(key);
      if (cards.children[i]!==item.row) cards.insertBefore(item.row,cards.children[i]||null);
      item.checkbox.checked=!value.hidden.includes(key);
      item.checkbox.disabled=busy;
      item.up.disabled=busy||i===0;
      item.down.disabled=busy||i===value.order.length-1;
    });
  }
  function accept(next) {
    value=next;
    render();
    window.dispatchEvent(new CustomEvent('workday-settings',{detail:next}));
  }
  async function load() {
    if (busy) return;
    const seq=++revision;
    try {
      const next=await api.preferences();
      if(seq!==revision)return;
      accept(next);
      if (next.error || next.loginNotice) message(next.error || next.loginNotice,true);
    } catch {
      if(seq===revision) message('设置读取失败，请重新打开设置',true);
    }
  }
  async function commit(patch,method='updatePreferences') {
    if (!value||busy) return;
    const focus=document.activeElement;
    revision++;
    busy=true;
    render();
    message(method==='updatePreferences'?'正在保存…':'等待确认…');
    try {
      const next=await (method==='updatePreferences'?api.updatePreferences(patch):api[method]());
      accept(next);
      message(next.error||next.loginNotice||(method==='updatePreferences'?'已保存':''),!!(next.error||next.loginNotice));
    } catch {
      message('未能保存设置，请重试',true);
    } finally {
      busy=false;
      render();
      if (focus?.isConnected && !focus.disabled && document.activeElement===document.body) focus.focus({preventScroll:true});
    }
  }
  for (const [id,key] of Object.entries(toggles)) {
    get(id).addEventListener('change',()=>commit({[key]:get(id).checked}));
  }
  get('wdRefreshSeconds').addEventListener('change',()=>commit({refreshSeconds:Number(get('wdRefreshSeconds').value)}));
  get('wdRestoreOrder').addEventListener('click',()=>commit({order:order.slice(),hidden:[]}));
  get('wdChooseFolder').addEventListener('click',()=>commit(null,'chooseFolder'));
  get('wdIntegration').addEventListener('click',()=>commit(null,'integration'));
  // Use the same controls for the accordion and the notification. A modal
  // makes the rest of the renderer inert, including navigation and the logo.
  const dialog=document.createElement('dialog');
  dialog.id='wdUpdateDialog';
  dialog.setAttribute('aria-labelledby','wdUpdateTitle');
  const heading=document.createElement('h2');
  heading.id='wdUpdateTitle';
  heading.tabIndex=-1;
  dialog.append(heading);
  document.body.append(dialog);
  const release=get('wdRelease');
  const updatesCard=sections.querySelector('[data-settings-section="updates"]');
  const checkedTime=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  let update={},actionId=0,calling='',received=false;
  function revealActions() {
    const panel=get('settingsPanel');
    if(dialog.open||panel.classList.contains('hidden')||updatesCard.getAttribute('aria-expanded')!=='true')return;
    const bounds=panel.getBoundingClientRect();
    const overflow=release.getBoundingClientRect().bottom+12-bounds.bottom;
    // Keep the card header visible even when the view is too short to fit
    // the whole release. The settings panel remains the only outer scroller.
    panel.scrollTop+=Math.max(0,Math.min(overflow,updatesCard.getBoundingClientRect().top-bounds.top));
  }
  // Recheck after the native accordion animation. Respect manual scrolling.
  let revealTimer;
  function stopReveal(){clearTimeout(revealTimer);}
  updatesCard.addEventListener('click',()=>{
    stopReveal();
    if(updatesCard.getAttribute('aria-expanded')==='true'){
      revealActions();
      revealTimer=setTimeout(revealActions,320);
    }
  });
  for(const event of ['wheel','pointerdown','keydown'])get('settingsPanel').addEventListener(event,stopReveal,{passive:true});
  function paintUpdate() {
    const view=updateView(update);
    const {available,required,working,downloading,installing}=view;
    const badge=get('wdUpdateBadge');
    badge.hidden=!view.badge;
    badge.textContent=view.badge;
    if(update.current)get('updatesSettingsSummary').textContent=update.current;
    get('wdReleaseLabel').textContent=view.label;
    get('wdRequiredNote').hidden=!required;
    const notes=get('wdReleaseNotes');
    notes.hidden=!available;
    // GitHub text is data only. Do not turn markdown, links or HTML into DOM.
    const body=update.notes||'此版本未提供更新说明。';
    if(notes.textContent!==body)notes.textContent=body;
    const progress=get('wdUpdateProgress');
    progress.hidden=!downloading;
    progress.value=view.percent;
    const status=get('wdUpdateNote');
    const last=update.checkedAt>0?'上次检查 '+checkedTime.format(update.checkedAt):'从 GitHub 获取正式版，更新前保留本机记录。';
    const detail=downloading?'正在下载 · '+view.percent+'%':update.message||last;
    if(status.textContent!==detail)status.textContent=detail;
    status.classList.toggle('error',update.phase==='error');
    const check=get('wdCheckUpdates'),install=get('wdInstallUpdate');
    const cancel=get('wdCancelUpdate'),quit=get('wdQuitUpdate');
    const occupied=working||!!calling;
    check.disabled=occupied;
    check.hidden=downloading||installing;
    check.textContent=update.phase==='checking'?'检查中…':update.phase==='error'?'重新检查':'检查更新';
    install.hidden=!view.canInstall;
    install.disabled=!view.canInstall||occupied;
    install.textContent=update.phase==='error'?'重试更新':'更新并重启';
    cancel.hidden=!view.canCancel;
    cancel.disabled=!view.canCancel||calling==='cancelUpdate';
    cancel.textContent=downloading?'取消下载':'取消';
    quit.hidden=!required||installing;
    quit.disabled=installing||calling==='quitForUpdate';
    get('wdOpenRelease').disabled=occupied;
    document.documentElement.toggleAttribute('data-wd-required',required);
    heading.textContent=installing?'正在安装更新':downloading?'正在下载更新':required?'需要更新 LAG Codex':'发现新版本';
    if(view.prompt&&!dialog.open){
      window.dispatchEvent(new CustomEvent('workday-expand'));
      dialog.append(release);
      dialog.showModal();
      heading.focus({preventScroll:true});
    }else if(dialog.open&&!available&&!installing){
      closeNotice();
    }
  }
  function closeNotice() {
    if(!dialog.open)return;
    dialog.close();
    get('wdReleaseSlot').append(release);
  }
  function receiveUpdate(next) {
    if(!next)return;
    received=true;
    const changed=next.version!==update.version||next.phase!==update.phase;
    update=next;
    paintUpdate();
    if(changed&&next.available&&!dialog.open)revealActions();
  }
  async function requestUpdate(method) {
    const seq=++actionId;
    calling=method;
    paintUpdate();
    try{
      const next=await api[method]();
      if(seq!==actionId)return;
      receiveUpdate(next);
      if(method==='cancelUpdate'&&!update.required&&update.phase!=='error'&&update.phase!=='installing'){
        update={...update,show:false};
        if(dialog.open)closeNotice();
        else if(updatesCard.getAttribute('aria-expanded')==='true')updatesCard.click();
      }
    }catch{
      if(seq===actionId)update={...update,phase:'error',message:'操作未完成，请重试。'};
    }finally{
      if(seq===actionId){calling='';paintUpdate();}
    }
  }
  for(const [id,method] of Object.entries({
    wdCheckUpdates:'checkUpdates',wdInstallUpdate:'installUpdate',wdCancelUpdate:'cancelUpdate',
    wdOpenRelease:'openRelease',wdQuitUpdate:'quitForUpdate'
  }))get(id).addEventListener('click',()=>void requestUpdate(method));
  dialog.addEventListener('cancel',e=>e.preventDefault());
  document.addEventListener('keydown',event=>{
    if(!dialog.open||event.key!=='Escape')return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if(!get('wdCancelUpdate').hidden)get('wdCancelUpdate').click();
  },true);
  paintUpdate();
  const unsubscribe=api.onUpdate(receiveUpdate);
  window.addEventListener('pagehide',()=>unsubscribe(),{once:true});
  void api.getUpdate().then(next=>{if(!received&&!actionId)receiveUpdate(next);})
    .catch(()=>{if(!received&&!actionId)receiveUpdate({phase:'error',message:'更新状态读取失败，请重新检查。'});});
  get('wdOpenReport').addEventListener('click',async()=>{
    const button=get('wdOpenReport');
    button.disabled=true;
    try { await api.open(); }
    catch { message('日报打开失败，请重试',true); }
    finally { button.disabled=false; }
  });
  get('settingsButton').addEventListener('click',()=>{
    if (get('settingsPanel').classList.contains('hidden')) return;
    if(updatesCard.getAttribute('aria-expanded')==='true')revealTimer=setTimeout(revealActions,180);
    message('');
    void load();
  });
  const dataCard=sections.querySelector('[data-settings-section="workday"]');
  dataCard.addEventListener('click',()=>{
    if (dataCard.getAttribute('aria-expanded')==='true') void load();
  });
  setInterval(()=>{
    if (!document.hidden && !get('settingsPanel').classList.contains('hidden')
      && dataCard.getAttribute('aria-expanded')==='true') void load();
  },15000);
  render();
  message('');
  void load();
})();
