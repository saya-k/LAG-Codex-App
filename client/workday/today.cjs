'use strict';
// Same Shanghai day boundary and cumulative counters as the archive reader.
// Only the final labels and counts cross the worker boundary.
const os=require('node:os'),path=require('node:path');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const {listFiles,readFile,day,iso,normalize,selectSession,addModel,sortedModels}=require('./archives.cjs');

function index(home,live=false){
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(path.join(home,'state_5.sqlite'),{readOnly:true});
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=250;');
    // Older desktop indexes can omit project associations, names or spawn
    // edges. Only select known metadata, never use prompts as a title.
    const columns=table=>new Set(db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(c=>c.name));
    const thread=columns('threads'),project=columns('projects'),edges=columns('thread_spawn_edges');
    const projects=thread.has('project_id')&&project.has('id')&&project.has('name');
    const parents=edges.has('child_thread_id')&&edges.has('parent_thread_id');
    if(live)return require('./live-task.cjs').candidates(db,thread,parents);
    const fields=['name','cwd','project_id','rollout_path'].map(k=>thread.has(k)?'t.'+k:'NULL AS '+k);
    const rows=db.prepare(
      'SELECT '+(parents?'coalesce(t.id,e.child_thread_id)':'t.id')+' AS id,'+fields.join(',')+','+
      (projects?'p.name':'NULL')+' AS project,'+(parents?'e.parent_thread_id':'NULL')+' AS parent '+
      'FROM threads t '+(projects?'LEFT JOIN projects p ON p.id=t.project_id ':'')+
      // A deleted agent can still have a valid parent and a live rollout.
      (parents?'FULL JOIN thread_spawn_edges e ON e.child_thread_id=t.id':'')
    ).all();
    return new Map(rows.map(t=>[t.id,t]));
  }finally{db.close()}
}
function clean(text){
  return String(text||'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,90);
}
function projectName(thread){
  const cwd=thread?.cwd||'';
  const paths=cwd.startsWith('/')?path.posix:path.win32;
  const dir=paths.normalize(cwd);
  const name=paths.basename(dir),up=paths.basename(paths.dirname(dir));
  const prefix=/^(codex|work|outputs|untitled|project)$/i.test(name)&&/^\d{4}-\d{2}-\d{2}$/.test(up)?up+' · ':'';
  return clean(thread?.project)||(name&&name!=='.'?clean(prefix+name):'')||'未分类项目';
}
function aggregate(result,threads,files,today){
  const groups=new Map(),chats=new Map(),labels=new Set(),models=new Map();
  function root(id){
    const seen=new Set();
    while(!seen.has(id)){
      seen.add(id);
      const parent=threads.get(id)?.parent||files.get(id)?.r.parent;
      if(!parent)return id;
      id=parent;
    }
    result.incomplete=true;
    return [...seen].sort()[0];
  }
  for(const [session,{r}] of files){
    if(r.invalid)result.incomplete=true;
    const snapshot=r.quotas.get(today);
    if(snapshot&&(!result.quota||snapshot.at>result.quota.at))result.quota=snapshot;
    const row=r.per.get(today),n=row?.count;
    if(!n)continue;
    for(const model of row.models.values())addModel(models,model);
    const id=root(session),thread=threads.get(id);
    if(!thread)result.incomplete=true;
    const key=thread?.project_id?'id:'+thread.project_id:'dir:'+normalize(thread?.cwd||'');
    if(!groups.has(key)){
      const base=projectName(thread);
      let name=base,i=1;
      while(labels.has(name))name=base+' · '+(++i);
      labels.add(name);
      groups.set(key,{name,total:0,chats:[]});
    }
    const project=groups.get(key);
    if(!chats.has(id)){
      const chat={id,title:clean(thread?.name)||'对话 '+(chats.size+1),tokens:0,last:0};
      chats.set(id,chat);
      project.chats.push(chat);
    }
    chats.get(id).tokens+=n;
    chats.get(id).last=Math.max(chats.get(id).last,row.last);
    project.total+=n;
    result.total+=n;
  }
  result.models=sortedModels(models);
  result.projects=[...groups.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name));
  for(const p of result.projects)p.chats.sort((a,b)=>b.tokens-a.tokens||a.title.localeCompare(b.title));
  return result;
}
const cache=new Map();
function empty(today){return {date:iso(today),total:0,projects:[],models:[],quota:null,incomplete:true}}
async function collect(home,today){
  let threads=new Map(),items;
  const result=empty(today);
  if(!path.isAbsolute(home)||/^[\\/]{2}/.test(home))return result;
  try{items=listFiles(home,today)}catch{return result}
  try{threads=index(home);result.incomplete=false}catch{/* Counts still work without the index. */}
  const wanted=new Set(items.map(item=>item.file)),files=new Map();
  for(const file of cache.keys())if(!wanted.has(file))cache.delete(file);
  for(const item of items){
    try{
      // Cache all daily deltas in each active file; changing days must not
      // discard the baseline of an open conversation.
      const r=await readFile(item,cache,Infinity);
      selectSession(files,item,r,threads.get(r.id)?.rollout_path);
    }catch{result.incomplete=true}
  }
  return aggregate(result,threads,files,today);
}

// Keep directory traversal, SQLite and streaming decompression off Electron's
// main thread. Serialize refreshes so each append updates the cache once.
const tag='workday-today';
if(!isMainThread&&workerData===tag){
  parentPort.on('message',async ({home,today,liveNow})=>{
    if(liveNow!==undefined){
      try{
        const rows=index(home,true);
        parentPort.postMessage(require('./live-task.cjs').latest(home,rows,liveNow,clean));
      }catch{parentPort.postMessage(null)}
      return;
    }
    try{parentPort.postMessage(await collect(home,today))}
    catch{parentPort.postMessage(empty(today))}
  });
}
let worker,queue=Promise.resolve();
function dispatch(home,today,liveNow){
  return new Promise((resolve,reject)=>{
    if(!worker){
      worker=new Worker(__filename,{workerData:tag});
      const instance=worker;
      instance.on('exit',()=>{if(worker===instance)worker=null});
    }
    const instance=worker;
    function finish(value){
      instance.off('message',finish);
      instance.off('error',failed);
      instance.off('exit',failed);
      instance.unref();
      if(value!==undefined)resolve(value);else reject(new Error('Reader unavailable'));
    }
    function failed(){finish()}
    instance.ref();
    instance.once('message',finish);
    instance.once('error',failed);
    instance.once('exit',failed);
    instance.postMessage({home,today,liveNow});
  });
}
// Use the same serial worker as the usage reader. Mini polls never trigger
// daily aggregation or persist a work item and never send IDs to the renderer.
function readLiveTask(home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),now=Date.now()){
  if(!path.isAbsolute(home)||/^[\\/]{2}/.test(home)||!Number.isFinite(now))return Promise.resolve(null);
  queue=queue.then(()=>dispatch(home,undefined,now)).catch(()=>null);
  return queue;
}
function readActivity(home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),now=Date.now()){
  const today=day(Number(now));
  queue=queue.then(()=>dispatch(home,today)).catch(()=>collect(home,today)).catch(()=>empty(today));
  return queue;
}
function forWidget(live){
  return {...live,projects:live.projects.map(p=>({...p,chats:p.chats.map(({title,tokens})=>({title,tokens}))}))};
}
async function readToday(home,now){return forWidget(await readActivity(home,now));}
module.exports={readToday,readActivity,forWidget,readLiveTask};
