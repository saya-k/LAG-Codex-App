'use strict';

(() => {
  const pad=n=>String(n).padStart(2,'0');
  function elapsed(task,now=Date.now()){
    if(!Number.isFinite(task?.startedAt))return '—';
    const end=task.running?now:task.endedAt;
    if(!Number.isFinite(end))return '—';
    const seconds=Math.max(0,Math.floor((end-task.startedAt)/1000));
    return (seconds>=3600?pad(Math.floor(seconds/3600))+':':'')+
      pad(Math.floor(seconds/60)%60)+':'+pad(seconds%60);
  }
  function week(snapshot,now=Date.now()){
    const {quota,prior}=snapshot||{};
    const source=quota&&(!prior||quota.at>=prior.at)?quota:prior;
    const w=source?.windows?.find(row=>row.minutes===10080&&row.resetsAt>now);
    return Number.isFinite(w?.usedPercent)&&w.usedPercent>=0&&w.usedPercent<=100
      ?Math.round((100-w.usedPercent)*10)/10+'%':'—';
  }
  if(typeof module==='object'){module.exports={week,elapsed};return;}

  const {document,workday}=window;
  const logo=document.querySelector('.titlebar .app-title');
  const bar=document.createElement('aside');
  bar.id='wdMini';
  bar.setAttribute('aria-label','Codex 迷你窗');
  const restore=logo.cloneNode(true);
  function label(id){
    const node=document.createElement('span');
    node.id=id;
    return node;
  }
  const quota=label('wdMiniQuota'),title=label('wdMiniTitle'),clock=label('wdMiniTime');
  title.dir='auto';
  bar.append(restore,quota,title,clock);
  document.body.append(bar);

  let compact=false,switching=false,expandQueued=false,sequence=0,readTimer,clockTimer,snapshot;
  const required=()=>document.documentElement.hasAttribute('data-wd-required');
  function paint(){
    const task=snapshot?.task;
    const time=elapsed(task);
    quota.textContent='周余 '+week(snapshot);
    const name=task?.title||'暂无对话';
    if(title.textContent!==name){
      title.textContent=name;
      title.title=task?.title||'';
    }
    clock.textContent=time;
    clock.classList.toggle('running',!!task?.running);
    clock.setAttribute('aria-label',(task?.running?'本轮耗时 ':'最近一轮耗时 ')+time);
  }
  function refresh(){
    clearTimeout(readTimer);
    clearInterval(clockTimer);
    const id=++sequence;
    if(!compact||document.hidden)return;
    async function read(){
      const data=await workday.miniData().catch(()=>null);
      if(id!==sequence)return;
      snapshot=data;
      paint();
      readTimer=setTimeout(read,2000);
    }
    void read();
    clockTimer=setInterval(paint,1000);
  }
  async function show(next){
    if(next===true&&required())return;
    if(switching){
      if(next===false)expandQueued=true;
      return;
    }
    switching=true;
    try{
      compact=await workday.mini(next);
      // An update dialog may arrive before the in-flight resize replies.
      if(compact&&(expandQueued||required()))compact=await workday.mini(false);
      document.documentElement.classList.toggle('wd-mini',compact);
      snapshot=null;
      paint();
      refresh();
    }finally{switching=false;expandQueued=false;}
  }
  window.addEventListener('workday-expand',()=>{
    if(compact||switching)void show(false);
  });
  for(const [node,enter] of [[logo,true],[restore,false]]){
    node.tabIndex=0;
    node.setAttribute('role','button');
    node.setAttribute('aria-label',enter?'双击切换到迷你窗':'双击恢复正常窗口');
    node.addEventListener('dblclick',e=>{
      if(e.button===0){e.preventDefault();void show(enter);}
    });
    node.addEventListener('keydown',e=>{
      if(!e.repeat&&(e.key==='Enter'||e.key===' ')){
        e.preventDefault();e.stopPropagation();void show(enter);
      }
    });
  }
  document.addEventListener('keydown',e=>{
    if(compact&&e.key==='Escape'){
      e.preventDefault();e.stopImmediatePropagation();void show(false);
    }
  },true);
  document.addEventListener('visibilitychange',refresh);
  // On renderer reload, restore the native window mode rather than drawing
  // a normal dashboard in a window that still has compact size constraints.
  void show();
})();
