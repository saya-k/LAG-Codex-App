'use strict';

// Read-only adapter for explicitly authorized usage reports.
// Construct a new, allow-listed payload; never serialize a raw
// Codex activity, session identifier, quota, work event or local path.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {day,iso}=require('../archives.cjs');
const {readActivity}=require('../today.cjs');
const {clean,legacyGroups,STAGES,localDatabase,parseDay}=require('../facts.cjs');

function text(value,limit,sid) {
  if(typeof value!=='string')return '';
  let safe=value.slice(0,4096);
  if(sid && (safe===sid || sid.length>=6))safe=safe.replaceAll(sid,'[编号]');
  // Titles are opt-in metadata, not prompt text. Drop path-like strings
  // and common key, login and thread identifiers even inside a title.
  safe=safe.replace(/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}/ig,'[编号]')
    .replace(/(?:github_pat_|gh[oprsu]_|xox[abprs]-|sk[-_]|AKIA)[a-z0-9._-]{6,}/ig,'[隐藏]')
    .replace(/(?:token|key|password|secret|authorization|passphrase|passwd|cookie|bearer|pwd|口令|令牌|账号|密码|密钥|授权码)\s*[:=：]\s*.*/ig,'[隐藏]')
    .replace(/LAG1:[A-Z2-9]{4}-[A-Z2-9]{4}|[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}/ig,'[隐藏]').replace(/\b[a-z0-9+_.=-]{26,}\b/ig,'[隐藏]');
  if(/(?:密码|密钥|口令|凭据|验证码|授权码|邀请码|password|passphrase|secret[ _-]?key|api[ _-]?key|bearer\s+)/i.test(safe))return '[敏感标题已隐藏]';
  const result=clean(safe,limit).trim();
  return /[\\/]/.test(result)?'[路径已隐藏]':result;
}

function archive(data,date) {
  function count(k) {
    let n=0;
    for(const entry of Object.values(data[k]?.[date]?.observations||{})){
      if(entry?.client==='codex' && Number.isSafeInteger(entry.tokens) && entry.tokens>0)n+=entry.tokens;
    }
    return Number.isSafeInteger(n) && n<=1e13?n:0;
  }
  // These are alternate snapshots of the same day, not two clients.
  return Math.max(count('days'),count('liveDays'));
}

function workTitles(date,profile,legacy) {
  const found=new Map(),local=new Set();
  function add(sid,title,ms,source) {
    const label=text(title,86,sid);
    if(!sid||!label||!Number.isFinite(ms))return;
    if(!found.has(sid))found.set(sid,new Map());
    const titles=found.get(sid);
    if(!titles.has(label)||titles.get(label).ms<ms)titles.set(label,{title:label,ms,source});
  }
  let db;
  try {
    db=new DatabaseSync(path.join(profile,'workday.sqlite3'),{readOnly:true});
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250;');
    const query=db.prepare(
      "SELECT session_id AS sid,source,work_id,json_extract(body,'$.at') AS stamp,"+
      "json_extract(body,'$.title') AS title,json_extract(body,'$.stage') AS stage FROM facts "+
      "WHERE day=? AND local=1 AND kind='work' AND source IN ('agent','manual') AND json_valid(body) "+
      "AND json_extract(body,'$.tool')='codex' AND NOT EXISTS (SELECT 1 FROM json_each(body,'$.tags') "+
      "WHERE lower(trim(value)) IN ('demo','test','simulation','mock','simulated')) ORDER BY seq"
    );
    const latest=new Map();
    for(const row of query.iterate(date))if(row.sid&&STAGES.has(row.stage))latest.set(row.work_id,row);
    for(const row of latest.values()){
      local.add(row.sid);
      add(row.sid,row.title,Date.parse(row.stamp),row.source==='manual'?'手填':'工作记录');
    }
  }catch{/* The embedded work log is optional. */}finally{db?.close()}
  for(const group of legacyGroups(date,legacy).days.get(date)?.values()||[]){
    for(const row of group.events)if(!local.has(row.sessionId))add(row.sessionId,row.title,row.ms,'Pw-Ai');
  }
  return sid=>[...(found.get(sid)?.values()||[])].sort((a,b)=>b.ms-a.ms).map(({title,source})=>({title,source}));
}

function breakdown(row,live,labels,budget) {
  // Leave room for the envelope under the server's 512 KiB limit. Never
  // attribute dropped rows to a different conversation or inflate totals.
  let assigned=0;
  const size=value=>Buffer.byteLength(JSON.stringify(value))+1;
  for(const p of live.projects){
    if(budget<=0||row.projects.length>=500||row.chats>=5000)break;
    const project={project:text(p.name,90)||'未分类项目',tokens:0,conversations:[]};
    budget-=size(project)+16;
    for(const c of p.chats){
      if(row.chats>=5000||budget<=0)break;
      if(!Number.isSafeInteger(c.tokens)||c.tokens<=0)throw Error('Invalid count');
      const jobs=labels(c.id);
      if(jobs.length>40)row.incomplete=true;
      const conversation={title:text(c.title,90,c.id)||'无标题',tokens:c.tokens,jobs:[]};
      budget-=size(conversation);
      if(budget<0)break;
      for(const job of jobs.slice(0,40)){
        const n=size(job);
        if(n>budget){row.incomplete=true;break}
        budget-=n;
        conversation.jobs.push(job);
      }
      project.conversations.push(conversation);
      project.tokens+=c.tokens;
      row.chats++;
      if(conversation.jobs.length)row.withJobs++;
    }
    if(project.tokens){
      row.projects.push(project);
      assigned+=project.tokens;
    }
  }
  if(assigned>live.total)throw Error('Invalid totals');
  if(assigned<live.total)row.incomplete=true;
  row.gap=(row.total||0)-assigned;
}

function deviceLabel(system=os){return text(system.hostname(),120)||'未知设备'}
function createReader({profile,version,home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),
  legacy=localDatabase(),clock=Date.now,activity=readActivity,system=os}){
  if(!path.isAbsolute(profile)||/^[\\/]{2}/.test(profile))throw Error('Local profile required');
  function identity(details=false) {
    // Only collect user identity for an approved request. No hardware
    // serial, MAC address, home directory or login credential is needed.
    const platform={win32:'Windows',darwin:'macOS (Darwin)'}[system.platform()]||system.platform();
    return {device:deviceLabel(system),user:text(system.userInfo().username,120)||'未知用户',
      os:text(platform+' '+system.release()+' · '+system.arch(),120),version:text(version,120),details:details===true};
  }
  async function read(span,details=false,fromDate,signal){
    if(!Number.isInteger(span)||span<1||span>30||typeof details!=='boolean')throw Error('Invalid range');
    const now=day(clock());
    const first=Math.max(now-span+1,fromDate?day(parseDay(fromDate)):now-span+1);
    if(first>now)throw Error('Clock precedes enrollment');
    let cached={};
    try{cached=JSON.parse(await fs.promises.readFile(path.join(profile,'daily-history-archive.json'),'utf8'))||{}}
    catch{/* Codex local records are sufficient without the cached archive. */}
    const days=[];
    for(let d=first;d<=now;d++){
      signal?.throwIfAborted();
      const date=iso(d);
      const live=await activity(home,Date.parse(date+'T12:00:00+08:00'));
      signal?.throwIfAborted();
      if(live.date!==date||!Number.isSafeInteger(live.total)||live.total<0||live.total>1e13)throw Error('Invalid activity');
      const total=d===now&&!live.incomplete?live.total:Math.max(live.total,archive(cached,date));
      const row={date,total:total||null,gap:0,incomplete:Boolean(live.incomplete),projects:[],chats:0,withJobs:0};
      if(details && total)breakdown(row,live,workTitles(date,profile,legacy),Math.floor(445_000/(now-first+1)));
      days.push(row);
    }
    const at=clock();
    if(day(at)!==now)throw Error('New reporting day');
    return {at,identity:identity(details),days};
  }
  return {deviceLabel:()=>deviceLabel(system),identity,read};
}
module.exports={createReader,deviceLabel};
