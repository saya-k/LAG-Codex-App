'use strict';
// Windows: the widget can open a native consent dialog; only the administrator can approve.
(() => {
  const labels={
    local:['仅本机 · 未上报','仅本机'],
    pending:['等待管理员批准 · 未上报用量','等待审核'],
    applying:['申请中 · 未上报用量','申请中'],
    blocked:['申请未完成 · 未上报用量','未接入'],
    connected:['已连接 · 自动上报中','上报中'],
    paused:['已连接 · 已暂停上报','已暂停'],
    offline:['已连接 · 待同步','待同步'],
    rejected:['管理员已拒绝申请 · 未上报用量','已拒绝'],
    revoked:['管理员已撤销授权 · 已停止上报','已撤销'],
    stopped:['已退出 · 不再自动申请','已退出'],
    unknown:['上报状态未知','状态未知']
  };
  function view(state){
    const phase=state?.phase??(state?.connected===true?'connected':state?.connected===false?'local':'unknown');
    const connected=state?.connected===true&&(phase==='connected'||phase==='offline');
    const waiting=phase==='pending'||(phase==='offline'&&!connected);
    let key='unknown';
    if(connected)key=state.paused?'paused':phase==='offline'||state.issue?'offline':'connected';
    else if(waiting)key=phase==='pending'?'pending':state.deviceRef?'applying':'blocked';
    else if(['local','rejected','revoked','stopped'].includes(phase))key=phase;
    const [summary,badge]=labels[key];
    return {connected,waiting,summary,badge,active:key==='connected',unknown:key==='unknown'};
  }
  function setupCompany(window){
    const {document,workday:api}=window;
    const get=id=>document.getElementById(id);
    if(typeof api?.requestCompanyReview!=='function'){
      get('wdCompanyRow')?.remove();
      get('wdCompanyBadge')?.remove();
      return;
    }
    const panel=get('settingsPanel'),summary=get('companySettingsSummary');
    const pause=get('wdCompanyPause'),disconnect=get('wdCompanyDisconnect');
    const note=get('wdCompanyNote'),retry=get('wdCompanyRetry');
    const settings=get('settingsButton'),badge=get('wdCompanyBadge');
    const clock=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',
      hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    let state=null,busy=false,revision=0,revealTimer;
    const visible=()=>!document.hidden&&!panel.classList.contains('hidden');
    function paint(failure=''){
      const ui=view(state);
      const {connected,waiting}=ui;
      summary.textContent=ui.summary;
      summary.classList.toggle('active',ui.active);
      badge.hidden=!ui.badge;
      get('wdCompanyBadgeText').textContent=ui.badge;
      badge.title='公司 · '+ui.summary+'，查看上报说明';
      badge.setAttribute('aria-label',badge.title);
      badge.classList.toggle('active',ui.active);
      get('wdCompanyWaiting').hidden=!waiting;
      const reference=waiting&&/^[0-9A-F]{8}$/.test(state.deviceRef)?state.deviceRef:'';
      get('wdCompanyDeviceRef').textContent=reference?'设备标识 '+reference:'';
      get('wdCompanyControls').hidden=!connected;
      get('wdCompanyActions').hidden=!connected&&!waiting;
      const canAsk=['local','stopped'].includes(state?.phase)&&!connected&&!waiting&&!ui.unknown;
      get('wdOptIn').hidden=!canAsk;
      get('wdRequestReview').disabled=!canAsk||busy;
      retry.hidden=!ui.unknown;
      pause.hidden=!connected;
      pause.disabled=busy||!connected;
      disconnect.disabled=busy||(!connected&&!waiting);
      pause.textContent=state?.paused?'恢复上报':'暂停上报';
      disconnect.textContent=waiting?'取消申请并退出':'退出公司上报';
      const scope='设备名、系统用户名、系统版本、软件版本及每日 Codex Token 用量';
      get('wdCompanyScope').textContent=connected?'上报范围：'+scope+(state.includeTitles?'、项目名、对话标题和工作标题。':'。'):'';
      const last=Date.parse(state?.lastSuccessAt);
      get('wdCompanyLast').textContent=!connected?'':Number.isFinite(last)?'最近成功：'+clock.format(last)+'（北京时间）':'尚无成功上报记录';
      const problem=ui.unknown?'无法读取上报状态，请重试。':state.issue||failure;
      const ended=['rejected','revoked'].includes(state?.phase);
      note.textContent=busy?'正在处理…':problem||(ended?'管理员未授权此设备。如有疑问，请联系管理员。':'');
      note.classList.toggle('error',!busy&&!!problem);
    }
    async function refresh(failure=''){
      if(busy)return;
      const id=++revision;
      let next;
      try{next=await api.companyStatus();}catch{/* Never display IPC exceptions. */}
      if(id!==revision)return;
      state=typeof next?.connected==='boolean'?next:null;
      paint(failure);
      if(failure&&visible())note.scrollIntoView({block:'nearest'});
    }
    async function run(operation,failure){
      if(busy||!visible())return;
      busy=true;
      revision++;
      paint();
      let result=false;
      try{result=await operation();}catch{/* Do not print IPC exceptions. */}
      busy=false;
      await refresh(result===true||result===null?'':failure);
    }
    pause.addEventListener('click',()=>{
      if(!view(state).connected)return;
      const paused=!state.paused;
      return run(()=>api.pauseCompany(paused),paused?'暂停未完成，请检查上报状态。':'恢复未完成，请重试。');
    });
    disconnect.addEventListener('click',()=>{
      const {connected,waiting}=view(state);
      if(!connected&&!waiting)return;
      return run(()=>api.disconnectCompany(),'退出未完成，请检查状态并重试。');
    });
    get('wdRequestReview').addEventListener('click',()=>{
      if(!['local','stopped'].includes(state?.phase)||get('wdRequestReview').disabled)return;
      return run(()=>api.requestCompanyReview(),'未能创建申请，请核实本机安全存储后重试。');
    });
    retry.addEventListener('click',()=>refresh());
    settings.addEventListener('click',()=>{
      if(visible())return refresh();
    });
    function reveal(){
      if(visible())get('wdCompanyRow').scrollIntoView({block:'start'});
    }
    badge.addEventListener('click',()=>{
      if(badge.hidden)return;
      if(!visible())settings.click();
      document.querySelector('#workdaySections [data-settings-section][aria-expanded="true"]')?.click();
      summary.focus({preventScroll:true});
      reveal();
      // The native settings accordion finishes its collapse after 250 ms.
      revealTimer=window.setTimeout(reveal,320);
    });
    const cancelReveal=()=>window.clearTimeout(revealTimer);
    for(const event of ['wheel','pointerdown','keydown'])panel.addEventListener(event,cancelReveal,{passive:true});
    const refreshVisible=()=>{if(!document.hidden)void refresh();};
    document.addEventListener('visibilitychange',refreshVisible);
    window.addEventListener('focus',refreshVisible);
    // Only read local state during an outstanding application. The connector
    // independently owns the server cadence and stops it on withdrawal.
    const timer=window.setInterval(()=>{if(view(state).waiting)refreshVisible();},5000);
    window.addEventListener('pagehide',()=>{cancelReveal();window.clearInterval(timer);},{once:true});
    refreshVisible();
  }
  if(typeof module==='object')module.exports={setupCompany};
  else setupCompany(window);
})();
