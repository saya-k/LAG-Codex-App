'use strict';

// Private, append-only Pw-Ai work events. Only the main process and the
// local structured-input command own the database or see session keys.
const {DatabaseSync} = require('node:sqlite');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {localDatabase,legacyGroups,combine,clean,parseDay,identifier,STAGES} = require('./facts.cjs');
const {todayKey} = require('./daily.cjs');
const APP_ID = 0x57444f54;
const provenance = {auto:'activity_observed',manual:'user_reported',agent:'agent_reported'};
const unavailable = () => ({ok:false,message:'本机工作记录库暂时不可用，请稍后重试。'});
const invalid = () => ({ok:false,message:'请检查日期、项目、工作名称和状态。'});
const externalId = s => typeof s === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(s) && !/^(sk|ghp|xoxb)[_-]/i.test(s);
const localPath = file => typeof file==='string' && path.isAbsolute(file) && !/^[\\/]{2}/.test(file);
const safeDay = value => { try { parseDay(value); return true; } catch { return false; } };

function transaction(db,fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function openStore(file,legacy) {
  if (!localPath(file) || (localPath(legacy) && path.relative(file,legacy)==='')) return null;
  const stat = fs.lstatSync(file,{throwIfNoEntry:false});
  if (stat && (!stat.isFile() || stat.nlink !== 1)) return null;
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=3000;');
    transaction(db,()=>{
      // Refuse to initialize or alter a foreign database, even if the
      // workday and legacy paths were accidentally configured alike.
      const {application_id:id} = db.prepare('PRAGMA application_id').get();
      if (id === APP_ID) {
        db.prepare('SELECT seq, day, record_key, source, work_id, session_id, event_id, body FROM facts LIMIT 0').all();
        return;
      }
      if (id || db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) throw Error('foreign database');
      db.exec('PRAGMA application_id='+APP_ID);
      db.exec(
        "CREATE TABLE facts(seq INTEGER PRIMARY KEY, day TEXT NOT NULL, record_key TEXT NOT NULL,"+
        "source TEXT NOT NULL, work_id TEXT NOT NULL, session_id TEXT NOT NULL, event_id TEXT NOT NULL UNIQUE,"+
        "kind TEXT NOT NULL DEFAULT 'work', local INTEGER NOT NULL DEFAULT 1, body TEXT NOT NULL) STRICT;"+
        "CREATE INDEX event_work ON facts(work_id,seq);"+
        "CREATE INDEX event_record ON facts(day,record_key,seq);"+
        "CREATE INDEX event_session ON facts(day,session_id);"+
        "CREATE UNIQUE INDEX observed_once ON facts(day,session_id) WHERE source='auto';"
      );
    });
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

// Select known fields only. No transcript, settings or unfiltered command
// payload is persisted. The original record and session keys stay private.
function fields(input) {
  return {
    project:clean(input.project,56), title:clean(input.title,80),
    goal:clean(input.goal,132), result:clean(input.result,260),
    summary:clean(input.summary,132), verification:clean(input.verification,132),
    blocker:clean(input.blocker,88), next_action:clean(input.next_action,120)
  };
}
function insert(db,{date,key=randomUUID(),job=key,session='',source,id=randomUUID(),at,stage,data}) {
  const body = {id,at,tool:'codex',work_id:job,session_id:session,stage,provenance:provenance[source],...data};
  db.prepare('INSERT INTO facts(day,record_key,source,work_id,session_id,event_id,body) VALUES(?,?,?,?,?,?,?)')
    .run(date,key,source,job,session,id,JSON.stringify(body));
  return key;
}

function eventOf(row) {
  const body=JSON.parse(row.body);
  return {...body,workId:row.record_key,next:body.next_action,ms:Date.parse(body.at),seq:row.seq};
}

function grouped(db,date,calendar) {
  const days = new Map();
  const query = db.prepare('SELECT seq,day,record_key,work_id,session_id,source'+(calendar?'':',body')+
    ' FROM facts WHERE day '+(calendar?'<=':'=')+' ? ORDER BY seq');
  for (const row of query.iterate(date)) {
    if (!days.has(row.day)) days.set(row.day,new Map());
    const items = days.get(row.day);
    if (!items.has(row.record_key)) items.set(row.record_key,{key:row.record_key,sessions:new Set(),events:[]});
    const item = items.get(row.record_key);
    if (row.session_id) item.sessions.add(row.session_id);
    item.source = row.source;
    item.job = row.work_id;
    if (!calendar) item.events.push(eventOf(row));
  }
  return days;
}

function merge(embedded=new Map(), legacy=new Map()) {
  const explicit = [], pending = [], claimed = new Set(), jobs = new Set();
  for (const item of embedded.values()) {
    if (item.source==='auto') { pending.push(item); continue; }
    explicit.push(item);
    jobs.add(item.job);
    for (const session of item.sessions) claimed.add(session);
  }
  // Keep distinct legacy jobs in a single conversation. A passive observation
  // is hidden if either store has a real submission for that conversation.
  const known = new Set(claimed);
  for (const [job,item] of legacy) {
    for (const session of item.sessions) known.add(session);
    if (jobs.has(job) || [...item.sessions].some(s=>claimed.has(s))) continue;
    explicit.push({...item,source:'legacy'});
  }
  return explicit.concat(pending.filter(item=>![...item.sessions].some(s=>known.has(s))));
}

function publicItem(group) {
  const {events,source,key} = group;
  if (source==='legacy') events.sort((a,b)=>a.ms-b.ms || a.seq-b.seq);
  const latest = events.at(-1);
  const {project,title,status,result,verification,next,time} = combine(events,0);
  const item = {project,title,status,result,verification,next,time,source};
  if (source!=='legacy') item.work_id=key;
  // A user's edit is a complete snapshot, not a concatenation of revisions.
  if (source==='manual') {
    item.result = (latest.stage==='cancelled'?'已取消。':'') + clean(latest.result,260);
    item.verification = clean(latest.verification,132);
  }
  return item;
}

function createRecords({file,legacy=localDatabase(),clock=Date.now}) {
  let db;
  try { db=openStore(file,legacy); } catch { db=null; }

  function write(fn) {
    if (!db) return unavailable();
    try { return transaction(db,fn); } catch { return unavailable(); }
  }

  function observe(live) {
    const now = clock();
    if (live?.date!==todayKey(now) || !Array.isArray(live.projects)) return invalid();
    return write(()=>{
      let added = 0;
      const exists = db.prepare('SELECT 1 FROM facts WHERE day=? AND session_id=? LIMIT 1');
      for (const p of live.projects) {
        for (const chat of p.chats || []) {
          const session = identifier(chat.id);
          if (!session || !Number.isSafeInteger(chat.tokens) || chat.tokens<=0 || exists.get(live.date,session)) continue;
          const at = Number.isSafeInteger(chat.last) && chat.last<=now && chat.last>0 &&
            todayKey(chat.last)===live.date ? chat.last : now;
          insert(db,{date:live.date,session,at:new Date(at).toISOString(),source:'auto',stage:'begin',
            data:fields({project:p.name,title:chat.title})});
          added++;
        }
      }
      return {ok:true,added};
    });
  }

  function append(input) {
    const now = clock(), today = todayKey(now);
    const date = input?.date ?? today;
    if (!safeDay(date) || date>today || !STAGES.get(input?.stage)) return invalid();
    const data = fields(input);
    if (!data.project || !data.title) return invalid();
    return write(()=>{
      let previous;
      if (input.work_id!==undefined && input.work_id!=='') {
        if (!identifier(input.work_id)) return invalid();
        previous = db.prepare('SELECT record_key,session_id,work_id FROM facts WHERE day=? AND record_key=? ORDER BY seq DESC LIMIT 1')
          .get(date,input.work_id);
        if (!previous) return {ok:false,message:'未找到该日工作，请刷新后重试。'};
      }
      const at = date+new Date(now+28800000).toISOString().slice(10,-1)+'+08:00';
      const key=insert(db,{date,at,data,stage:input.stage,source:'manual',key:previous?.record_key,
        job:previous?.work_id,session:previous?.session_id});
      return {ok:true,work_id:key};
    });
  }

  function submit(input) {
    if (!externalId(input?.id) || !externalId(input.work_id) || !STAGES.has(input.stage) ||
        (input.tool && input.tool!=='codex') || (input.session_id && !identifier(input.session_id))) return invalid();
    const data = fields(input);
    if (!data.title || !data.project) return invalid();
    return write(()=>{
      const duplicate=db.prepare('SELECT record_key,work_id FROM facts WHERE event_id=?').get(input.id);
      if (duplicate) return duplicate.work_id!==input.work_id ? invalid() :
        {ok:true,recorded:true,work_id:duplicate.record_key,duplicate:true};
      const now=clock(), date=todayKey(now);
      const last=db.prepare('SELECT record_key,session_id FROM facts WHERE work_id=? ORDER BY seq DESC LIMIT 1').get(input.work_id);
      const session=input.session_id || last?.session_id || '';
      const key=insert(db,{date,session,source:'agent',stage:input.stage,at:new Date(now).toISOString(),
        data,id:input.id,job:input.work_id,key:last?.record_key});
      return {ok:true,recorded:true,work_id:key,duplicate:false};
    });
  }

  function load(date,calendar) {
    const old = legacyGroups(date,legacy,calendar);
    let local;
    try { if(db) local=grouped(db,date,calendar); } catch { /* Keep legacy reports readable. */ }
    return {available:Boolean(local)||old.available,local:local||new Map(),old:old.days};
  }

  function readDay(date) {
    const {available,local,old}=load(date,false);
    const groups=merge(local.get(date),old.get(date));
    const items=groups.map(publicItem).sort((a,b)=>b.time.localeCompare(a.time));
    return {available,count:groups.reduce((sum,g)=>sum+g.events.length,0),items};
  }

  function readCalendar(today) {
    const {available,local,old}=load(today,true);
    const dates=[...new Set([...local.keys(),...old.keys()])].sort();
    const days=dates.map(date=>({date,count:merge(local.get(date),old.get(date)).length}));
    return {available,days};
  }

  function status() {
    const value={available:false,records:0,legacy:false};
    try {
      value.records=db.prepare('SELECT count(*) AS n FROM facts').get().n;
      value.available=true;
    } catch { /* Main process shows an unavailable state. */ }
    if (localPath(legacy) && fs.existsSync(legacy)) {
      let old;
      try {
        old=new DatabaseSync(legacy,{readOnly:true});
        old.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
        old.prepare('SELECT seq,kind,local,body FROM facts LIMIT 0').all();
        value.legacy=true;
      } catch { /* A separate Pw-Ai database is optional. */ }
      finally { old?.close(); }
    }
    return value;
  }
  function close() { db?.close(); db=null; }
  return {observe,append,submit,readDay,readCalendar,status,close};
}

module.exports = {createRecords};
