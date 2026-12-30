'use strict';
// Local Codex only. No server, transport or data files. Keep counts in memory.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const os=require('node:os');
const DAY=86400000, OFFSET=8*3600000, day=t=>Math.floor((t+OFFSET)/DAY);
const iso=d=>new Date(d*DAY).toISOString().slice(0,10);
function listFiles(home,first){
  const files=[];
  for(const folder of ['sessions','archived_sessions']){
    const dir=path.join(home,folder);
    if(folder==='archived_sessions'&&!fs.existsSync(dir))continue;
    function walk(d){
      for(const ent of fs.readdirSync(d,{withFileTypes:true})){
        const file=path.join(d,ent.name);
        if(ent.isSymbolicLink())continue;
        if(ent.isDirectory()){walk(file);continue}
        if(!ent.isFile()||!/^rollout-.*\.jsonl(?:\.zst)?$/i.test(ent.name))continue;
        const st=fs.statSync(file,{throwIfNoEntry:false});
        if(!st||!st.size)continue;
        if(day(st.mtimeMs)<first&&ent.name.slice(8,18)<iso(first))continue;
        files.push({file,st,packed:file.endsWith('.zst')});
      }
    }
    walk(dir);
  }
  return files.sort((a,b)=>Number(a.packed)-Number(b.packed)||b.st.mtimeMs-a.st.mtimeMs);
}
function initial(){
  return {id:null,parent:null,total:null,per:new Map(),pos:0,duplicate:0,reset:0,different:0,invalid:0,
    firstBase:0,events:0,model:'',effort:'',quotas:new Map()};
}
function label(value){
  return typeof value==='string'&&/^[a-z0-9][a-z0-9._-]{0,79}$/i.test(value)?value:'';
}
function addModel(rows,{model,effort,tokens}){
  const key=model+':'+effort;
  const row=rows.get(key);
  if(row)row.tokens+=tokens;
  else rows.set(key,{model,effort,tokens});
}
function sortedModels(rows){
  return [...rows.values()].sort((a,b)=>b.tokens-a.tokens||
    a.model.localeCompare(b.model,'en')||a.effort.localeCompare(b.effort,'en'));
}
function rememberQuota(r,at,limits){
  // Earlier Codex builds omitted the ID. Never mix a separate premium or
  // model-specific bucket into the main quota, nor return account fields.
  if(!limits||(limits.limit_id??(limits.limit_name?'':'codex'))!=='codex')return;
  const d=day(at);
  if(r.quotas.get(d)?.at>at)return;
  const windows=[];
  for(const w of [limits.primary,limits.secondary]){
    if(!w)continue;
    const {window_minutes:minutes,used_percent:usedPercent,resets_at:reset}=w;
    if(!Number.isSafeInteger(minutes)||minutes<=0||!Number.isFinite(usedPercent)||
        usedPercent<0||usedPercent>100||!Number.isSafeInteger(reset))continue;
    const resetsAt=reset<1e12?reset*1000:reset;
    if(resetsAt<=at||resetsAt>8640000000000000||windows.some(x=>x.minutes===minutes))continue;
    windows.push({minutes,usedPercent,resetsAt});
  }
  if(windows.length)r.quotas.set(d,{at,windows});
}
function consume(r,record,until){
  if(record.type==='session_meta'){
    if(!r.id){r.id=record.payload.id;r.parent=record.payload.parent_thread_id||null}
    return;
  }
  if(record.type==='turn_context'){
    // Switching models mid-thread must not relabel earlier deltas. Do not
    // retain any other fields from the turn, especially instructions.
    const p=record.payload,settings=p?.collaboration_mode?.settings;
    r.model=label(p?.model??settings?.model);
    r.effort=label(p?.effort??p?.reasoning_effort??settings?.reasoning_effort).toLowerCase();
    return;
  }
  if(record.type!=='event_msg'||record.payload?.type!=='token_count')return;
  const now=Date.parse(record.timestamp);
  if(!Number.isFinite(now)){r.invalid++;return}
  if(now>=until)return;
  // Quota-only snapshots can carry a repeated token counter or no counter.
  rememberQuota(r,now,record.payload.rate_limits);
  const info=record.payload.info;if(!info)return;
  const total=info.total_token_usage?.total_tokens,last=info.last_token_usage?.total_tokens;
  if(!Number.isSafeInteger(total)||total<0){r.invalid++;return}
  const prev=r.total;r.total=total;
  if(prev===total){r.duplicate++;return}
  // A fork may start with a nonzero baseline. Carry the counter across midnight.
  let n=total;
  if(prev==null||total<prev){
    if(prev!==null)r.reset++;
    if(Number.isSafeInteger(last)&&last>=0){n=last;if(prev==null)r.firstBase=total-last}
    else if(r.parent&&prev==null){r.invalid++;return}
  }else{
    n=total-prev;
    if(Number.isSafeInteger(last)&&last!==n)r.different++;
  }
  if(n<=0)return;
  const d=day(now),v=r.per.get(d)||{count:0,last:0,events:0,models:new Map()};
  addModel(v.models,{model:r.model,effort:r.effort,tokens:n});
  v.count+=n;v.last=Math.max(v.last,now);v.events++;r.per.set(d,v);r.events++;
}
async function readFile(item,cache,until){
  const {file,st,packed}=item,old=cache.get(file);
  if(old&&old.size===st.size&&old.mtime===st.mtimeMs&&old.ino===st.ino)return old.r;
  let r=initial();
  if(!packed&&old&&old.ino===st.ino&&old.size<st.size&&old.mtime<=st.mtimeMs)r=structuredClone(old.r);
  const stream=fs.createReadStream(file,{start:r.pos,end:st.size-1,highWaterMark:512*1024});
  let input=stream;
  if(packed){
    input=zlib.createZstdDecompress({chunkSize:256*1024});
    stream.on('error',e=>input.destroy(e));stream.pipe(input)
  }
  // Skip large user/tool/image lines, including lines spanning multiple blocks.
  let rest=Buffer.alloc(0),skip=false,cursor=r.pos;
  function wanted(buf){
    const head=buf.subarray(0,240).toString('utf8');
    return head.includes('"token_count"')||head.includes('"turn_context"')||
      (r.id==null&&head.includes('"session_meta"'));
  }
  function parse(buf){
    if(!wanted(buf))return;
    try{consume(r,JSON.parse(buf.toString('utf8')),until)}catch{r.invalid++}
  }
  try{
    for await(const chunk of input){
      let p=0;
      while(p<chunk.length){
        let q=chunk.indexOf(10,p);
        if(q===-1){
          const tail=chunk.subarray(p);
          if(!skip){
            if(rest.length+tail.length>4*1024*1024)skip=true;
            else if(!rest.length&&tail.length>=240&&!wanted(tail))skip=true;
            else rest=Buffer.concat([rest,tail]);
          }
          cursor+=tail.length;break
        }
        if(!skip){
          const line=chunk.subarray(p,q);
          if(rest.length)parse(Buffer.concat([rest,line]));else parse(line)
        }
        cursor+=q-p+1;r.pos=cursor;
        rest=Buffer.alloc(0);skip=false;p=q+1;
      }
    }
    if(packed&&rest.length&&!skip)parse(rest);
  }finally{stream.destroy();if(packed)input.destroy()}

  if(!r.id)throw Error('No session metadata');
  cache.set(file,{r,mtime:st.mtimeMs,size:st.size,ino:st.ino});
  return r;
}

// Compare the local session counter to the native collector. Never add an
// entire archive on top of a cached total: only fill a positive, verified gap.
function fill(history,totals){
  if(!history||!Array.isArray(history.daily))return history;
  const rows=new Map(history.daily.map(x=>[x.date,x]));
  for(const [date,n] of totals){
    const row=rows.get(date)||{date,tokens:0,cost:0};
    const delta=n-Number(row.tokens||0);
    if(delta<=0)continue;
    function add(item={}){
      return {...item,tokens:Number(item.tokens||0)+delta,
        unclassifiedTokens:Number(item.unclassifiedTokens??(item.tokenComponentsAvailable?0:item.tokens??0))+delta};
    }
    const key='归档 · 模型未标注';
    rows.set(date,{...add(row),
      perClient:{...row.perClient,codex:add(row.perClient?.codex)},
      perModel:{...row.perModel,[key]:add(row.perModel?.[key])}});
  }
  return {...history,daily:[...rows.values()].sort((a,b)=>a.date.localeCompare(b.date))};
}
function normalize(file){
  const value=path.normalize(file.replace(/^\\\\\?\\/,''));
  return process.platform==='win32'?value.toLowerCase():value;
}
function selectSession(files,item,r,rollout){
  const canonical=normalize(rollout||''),file=normalize(item.file);
  const priority=(file===canonical||file===canonical+'.zst'?2:0)+(item.packed?0:1);
  if(!files.has(r.id)||priority>files.get(r.id).priority)files.set(r.id,{r,priority});
}
function archivePaths(home){
  let db;
  const paths=new Map();
  try{
    const {DatabaseSync}=require('node:sqlite');
    db=new DatabaseSync(path.join(home,'state_5.sqlite'),{readOnly:true});
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250;');
    for(const row of db.prepare('SELECT id,rollout_path FROM threads').iterate())paths.set(row.id,row.rollout_path);
  }catch{/* Prefer plain live copies when the local index is not available. */}
  finally{db?.close()}
  return paths;
}
async function scan(home,now){
  const last=day(now),first=last-29;
  const paths=archivePaths(home),files=new Map(),totals=new Map(),groups=new Map();
  let quota=null;
  for(const item of listFiles(home,first)){
    try{
      const r=await readFile(item,new Map(),Infinity);
      selectSession(files,item,r,paths.get(r.id));
    }catch{/* One incomplete or deleted file must not hide other sessions. */}
  }
  for(const {r} of files.values()){
    for(const [d,snapshot] of r.quotas){
      if(d>=first&&d<last&&(!quota||snapshot.at>quota.at))quota=snapshot;
    }
    for(const [d,row] of r.per){
      if(d<first||d>=last)continue; // the original collector owns live today
      const date=iso(d);
      totals.set(date,(totals.get(date)||0)+row.count);
      if(!groups.has(date))groups.set(date,new Map());
      for(const model of row.models.values())addModel(groups.get(date),model);
    }
  }
  const history=[...groups.keys()].sort().map(date=>({date,models:sortedModels(groups.get(date))}));
  return {totals,history,quota};
}
async function complete(home,now=Date.now()){return (await scan(home,now)).totals}
const empty=()=>({totals:new Map(),history:[],quota:null});
let cache;
function cached(home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),now=Date.now()){
  // A new day can start during the 30-minute cache lifetime. Invalidate
  // both the totals and the model series at the same UTC+8 boundary.
  if(!cache||cache.home!==home||cache.day!==day(now))cache={home,day:day(now),last:empty()};
  const entry=cache;
  if(!entry.current||now>=entry.expires){
    entry.expires=now+1800000;
    entry.current=Promise.resolve().then(()=>{
      if(!path.isAbsolute(home)||/^[\\/]{2}/.test(home))return empty();
      return scan(home,now);
    }).then(v=>(entry.last=v)).catch(()=>{entry.expires=now+60000;return entry.last});
  }
  return entry.current;
}
async function warm(){return (await cached()).totals}
async function modelHistory(home,now){return (await cached(home,now)).history}
function lastQuota(){return cache?.last.quota??null}
function withLocalCounts(history,prior,today){
  const map=new Map(prior);
  if(today?.date&&today.total>0)map.set(today.date,today.total);
  if(!map.size)return history;
  const enriched=fill({...history,daily:history?.daily||[]},map);
  if(history?.deviceHistories?.length===1){
    const only=history.deviceHistories[0];
    return {...enriched,deviceHistories:[{...only,history:fill(only.history,map)}]};
  }
  return enriched;
}
async function reconcile(history){
  const prior=await warm();
  // A cold native scan may have no registered device yet. Keep the local
  // series available in that interval without copying any thread titles.
  const today=history?.deviceHistories?.length ? null : await require('./today.cjs').readToday();
  return withLocalCounts(history,prior,today);
}
function daily(key){return cache?.last.totals.get(key)}
module.exports={fill,warm,reconcile,complete,daily,withLocalCounts,listFiles,readFile,day,iso,
  addModel,sortedModels,selectSession,normalize,modelHistory,lastQuota};
