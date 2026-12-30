'use strict';

// Worker-only feed for the compact view. Follow the latest active desktop
// turn, not a foreground tab inferred from a window title or a recent rename.
const fs=require('node:fs'),path=require('node:path');
const {normalize}=require('./archives.cjs');
const history=24*3600000,stale=30*60000,maxTail=32*1024*1024;
const cache=new Map();

function candidates(db,columns,edges){
  if(!columns.has('rollout_path'))return [];
  const filters=['t.rollout_path IS NOT NULL'];
  if(columns.has('archived'))filters.push('coalesce(t.archived,0)=0');
  if(columns.has('attached_thread_parent_id'))filters.push('t.attached_thread_parent_id IS NULL');
  if(columns.has('parent_thread_id'))filters.push('t.parent_thread_id IS NULL');
  if(edges)filters.push('NOT EXISTS (SELECT 1 FROM thread_spawn_edges e WHERE e.child_thread_id=t.id)');
  if(columns.has('source'))filters.push(
    "coalesce(t.source,'') IN ('','vscode','desktop','{\"custom\":\"atlas\"}','{\"custom\":\"chatgpt\"}')");
  if(columns.has('originator'))filters.push("(coalesce(t.originator,'')='' OR t.originator LIKE '%desktop%')");
  const order=['recency_at_ms','updated_at_ms','updated_at'].find(k=>columns.has(k));
  return db.prepare('SELECT t.id,t.rollout_path,'+(columns.has('name')?'t.name':'NULL AS name')+
    ' FROM threads t WHERE '+filters.join(' AND ')+(order?' ORDER BY t.'+order+' DESC':'')+' LIMIT 16').all();
}

// Current Codex Desktop adds a numeric ordinal between timestamp and type.
const envelope=/^\s*\{\s*(?:"timestamp"\s*:\s*"([^"]+)"\s*,\s*)?(?:"ordinal"\s*:\s*\d+\s*,\s*)?"type"\s*:\s*"(session_meta|event_msg)"\s*,\s*(?:"timestamp"\s*:\s*"([^"]+)"\s*,\s*)?"payload"\s*:\s*\{\s*/;
function identity(fd,id){
  const buf=Buffer.allocUnsafe(1024);
  const n=fs.readSync(fd,buf,0,buf.length,0);
  const head=buf.toString('utf8',0,n).split('\n',1)[0];
  const m=envelope.exec(head);
  if(m?.[2]!=='session_meta'||/"id"\s*:\s*"([^"]+)"/.exec(head)?.[1]!==id)return null;
  if(/"parent_thread_id"\s*:\s*"|"subagent"\s*:|"source"\s*:\s*"(?:subagent|cli|exec)"/.test(head))return null;
  // Forked rollouts can include a copy of the old branch's earlier events.
  return Date.parse(m[1]||m[3])||0;
}

// Only inspect event envelopes, IDs and numeric time fields. Never deserialize
// messages, prompts or tool payloads (task_complete may include a long answer).
function consume(state,buf,start,end){
  const head=buf.toString('utf8',start,Math.min(start+512,end));
  const m=envelope.exec(head);
  if(m?.[2]!=='event_msg')return;
  const at=Date.parse(m[1]||m[3]);
  if(!Number.isFinite(at)||at<state.since)return;
  const payload=head.slice(m[0].length);
  const kind=/^"type"\s*:\s*"([a-z_]+)"/.exec(payload)?.[1];
  if(!kind)return;
  const key=/"turn_id"\s*:\s*"([a-zA-Z0-9_.:-]+)"/.exec(payload)?.[1];
  const prev=state.turn;
  if(kind==='task_started'||kind==='turn_started'){
    if(!prev||at>=prev.last)state.turn={key,startedAt:at,endedAt:null,last:at};
    return;
  }
  if(prev&&(at<prev.last||(key&&prev.key&&key!==prev.key)))return;
  if(['task_complete','turn_complete','turn_aborted','task_aborted'].includes(kind)){
    const tail=buf.toString('utf8',Math.max(start,end-1024),end);
    const duration=Number(/"duration_ms"\s*:\s*(\d{1,12})\s*[,}]/.exec(tail)?.[1]);
    const startedAt=Number.isFinite(duration)?at-duration:prev?.startedAt;
    if(startedAt>=state.since&&!prev?.endedAt)state.turn={key,startedAt,endedAt:at,last:at};
  }else if(prev&&!prev.endedAt)prev.last=at;
}

// Seek backwards on a cold poll: a recent small turn shouldn't cost a full
// history scan. The partial first line is ignored unless the window starts at 0.
function readTail(fd,size,from,append){
  const chunks=[];
  let offset=size;
  while(offset>from){
    const block=Buffer.allocUnsafe(Math.min(offset-from,256*1024));
    offset-=block.length;
    for(let length=0;length<block.length;){
      const n=fs.readSync(fd,block,length,block.length-length,offset+length);
      if(!n)throw Error('Rollout changed while reading');
      length+=n;
    }
    chunks.push(block);
    if(!append&&(block.includes('"task_started"')||block.includes('"turn_started"'))){
      const last=block.lastIndexOf(10);
      for(let p=block.indexOf(10);p>=0&&p<last;p=block.indexOf(10,p+1)){
        const line=block.toString('utf8',p+1,Math.min(p+385,block.length));
        const m=envelope.exec(line);
        if(m?.[2]==='event_msg'&&/^"type"\s*:\s*"(?:task_started|turn_started)"/.test(line.slice(m[0].length))){
          return {offset,buf:chunks.length===1?block:Buffer.concat(chunks.reverse())};
        }
      }
    }
  }
  return {offset,buf:chunks.length===1?chunks[0]:Buffer.concat(chunks.reverse())};
}

function read(file,id){
  const st=fs.statSync(file);
  if(!st.isFile()||!st.size)return null;
  const old=cache.get(file);
  const same=old&&old.id===id&&old.ino===st.ino&&old.mtime<=st.mtimeMs;
  if(same&&old.size===st.size&&old.mtime===st.mtimeMs)return old.turn;
  const fd=fs.openSync(file,'r');
  try{
    const append=same&&old.size<st.size&&st.size-old.pos<=maxTail;
    const since=append?old.since:identity(fd,id);
    if(since===null)return null;
    const state={id,ino:st.ino,size:st.size,mtime:st.mtimeMs,since,turn:append?old.turn:null};
    // Bounded cold reads. Avoid rescanning a whole long chat on every tick.
    const {offset,buf}=readTail(fd,st.size,append?old.pos:Math.max(0,st.size-maxTail),append);
    let pos=0;
    for(let end;(end=buf.indexOf(10,pos))!==-1;pos=end+1){
      if(append||!offset||pos)consume(state,buf,pos,end);
    }
    state.pos=offset+pos; // retry an unfinished line after the next append
    cache.set(file,state);
    return state.turn;
  }finally{fs.closeSync(fd)}
}

function inside(dir,file){
  const rel=path.relative(dir,file);
  return rel&&!rel.startsWith('..')&&!path.isAbsolute(rel);
}
function latest(home,rows,now,clean){
  const dir=normalize(path.join(home,'sessions'));
  const root=normalize(fs.realpathSync(dir));
  const keep=new Set();
  let best;
  for(const row of rows){
    try{
      const file=normalize(row.rollout_path);
      if(!/^rollout-.+\.jsonl$/i.test(path.basename(file))||!path.isAbsolute(file)||/^[\\/]{2}/.test(file)||
          (!inside(dir,file)&&!inside(root,file)))continue;
      const canonical=normalize(fs.realpathSync(file));
      if(!inside(root,canonical))continue;
      keep.add(canonical);
      const turn=read(canonical,row.id);
      if(!turn||turn.last>now)continue;
      const running=turn.endedAt===null;
      if(now-turn.last>(running?stale:history))continue;
      if(!best||running>best.running||(running===best.running&&turn.last>best.last)){
        best={title:clean(row.name)||'未命名对话',startedAt:turn.startedAt,endedAt:turn.endedAt,running,last:turn.last};
      }
    }catch{/* One inaccessible or in-progress rollout must not hide other chats. */}
  }
  for(const file of cache.keys())if(!keep.has(file))cache.delete(file);
  if(!best)return null;
  const {title,startedAt,endedAt,running}=best;
  return {title,startedAt,endedAt,running};
}

module.exports={candidates,latest};
