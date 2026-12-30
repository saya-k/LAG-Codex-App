'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {readLiveTask,readToday}=require('../today.cjs');

const now=Date.parse('2026-12-29T16:00:05.000Z');
function record(at,type,fields={}){
  return JSON.stringify({timestamp:new Date(now+at).toISOString(),type:'event_msg',payload:{type,...fields}})+'\n';
}
function setup(t,minimal=false){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'lag-live-'));
  const dir=path.join(home,'sessions');
  fs.mkdirSync(dir);
  const db=new DatabaseSync(path.join(home,'state_5.sqlite'));
  db.exec(minimal?'CREATE TABLE threads(id TEXT PRIMARY KEY,name TEXT,rollout_path TEXT)':
    'CREATE TABLE threads(id TEXT PRIMARY KEY,name TEXT,rollout_path TEXT,title TEXT,first_user_message TEXT,'+
    'source TEXT,originator TEXT,attached_thread_parent_id TEXT,archived INTEGER,updated_at_ms INTEGER);'+
    'CREATE TABLE thread_spawn_edges(child_thread_id TEXT,parent_thread_id TEXT)');
  t.after(()=>{
    db.close();
    for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));
    fs.rmdirSync(dir);
    for(const name of fs.readdirSync(home))fs.unlinkSync(path.join(home,name));
    fs.rmdirSync(home);
  });
  function add(id,name,events,meta={},created=-2*86400000){
    const file=path.join(dir,'rollout-'+id+'.jsonl');
    db.prepare('INSERT INTO threads(id,name,rollout_path) VALUES(?,?,?)').run(id,name,file);
    const first={timestamp:new Date(now+created).toISOString(),type:'session_meta',payload:{id,...meta}};
    fs.writeFileSync(file,JSON.stringify(first)+'\n'+events);
    return file;
  }
  return {add,home,db,task:(at=0)=>readLiveTask(home,now+at)};
}

test('active turn crosses midnight, partial append and a long final answer freeze at measured time',async t=>{
  const {add,home,task,db}=setup(t,true);
  const file=add('main','检查\n方案',record(-64000,'task_started',{turn_id:'a'}));
  const expected={title:'检查 方案',startedAt:now-64000,endedAt:null,running:true};
  assert.deepEqual(await task(),expected);
  const end=record(1000,'task_complete',{turn_id:'a',last_agent_message:'secret'.repeat(170000),duration_ms:64989});
  fs.appendFileSync(file,end.slice(0,-12));
  assert.deepEqual(await task(2000),expected);
  fs.appendFileSync(file,end.slice(-12));
  db.exec("UPDATE threads SET name='换标题' WHERE id='main'");
  const completed={title:'换标题',startedAt:now+1000-64989,endedAt:now+1000,running:false};
  const [a,b,usage]=await Promise.all([task(3000),task(7000),readToday(home,now+8000)]);
  assert.deepEqual(a,completed);
  assert.deepEqual(b,completed);
  assert.equal(usage.total,0);
  assert.equal(await task(86400000+1001),null);
});

test('active desktop conversation wins over recent completion, child agents, archived or forked history',async t=>{
  const {add,db,task}=setup(t);
  const file=add('old','首个主线程',record(-60000,'task_started',{turn_id:'t'}));
  add('new','另一对话',record(-20000,'task_started')+record(-10000,'task_complete'));
  add('agent','不显示',record(-500,'task_started'));
  db.exec("INSERT INTO thread_spawn_edges VALUES('agent','old')");
  add('child','不显示',record(-500,'task_started'),{parent_thread_id:'old'});
  add('source','不显示',record(-500,'task_started'),{source:{subagent:{}}});
  add('attached','不显示',record(-500,'task_started'));
  add('hidden','不显示',record(-500,'task_started'));
  add('cli','不显示',record(-500,'task_started'));
  add('fork','不显示',record(-500,'task_started'),{},-100);
  db.exec("UPDATE threads SET source='vscode',originator='Codex Desktop';"+
    "UPDATE threads SET attached_thread_parent_id='old' WHERE id='attached';"+
    "UPDATE threads SET archived=1 WHERE id='hidden';UPDATE threads SET source='cli' WHERE id='cli'");
  fs.appendFileSync(file,record(-20,'turn_aborted',{turn_id:'wrong'}));
  assert.equal((await task()).title,'首个主线程');
  fs.appendFileSync(file,record(500,'turn_aborted',{turn_id:'t'}));
  assert.deepEqual(await task(500),{title:'首个主线程',startedAt:now-60000,endedAt:now+500,running:false});
  fs.appendFileSync(file,record(1000,'task_started')+record(1500,'task_aborted'));
  assert.deepEqual(await task(2000),{title:'首个主线程',startedAt:now+1000,endedAt:now+1500,running:false});
  fs.unlinkSync(file);
  assert.equal((await task(3000)).title,'另一对话');
});

test('fresh activity ranks concurrent turns; idle unfinished turns expire and never show prompt fields',async t=>{
  const {add,db,task}=setup(t);
  const pathA=add('chat',null,record(-7200000,'task_started'));
  db.exec("UPDATE threads SET title='secret',first_user_message='secret'");
  assert.equal(await task(),null);
  fs.appendFileSync(pathA,record(-10000,'token_count'));
  assert.equal((await task()).title,'未命名对话');
  add('second','另一个',record(-6000,'task_started'));
  assert.equal((await task()).title,'另一个');
  fs.appendFileSync(pathA,record(-3000,'item_completed'));
  assert.deepEqual(await task(),{title:'未命名对话',startedAt:now-7200000,endedAt:null,running:true});
  fs.writeFileSync(pathA,'incomplete');
  assert.equal((await task()).title,'另一个');
});

test('rejects mismatched session identity, external paths, injected event strings and invalid home',async t=>{
  const {add,home,db,task}=setup(t);
  assert.equal(await task(),null);
  assert.equal(await readLiveTask('//example/path',now),null);
  assert.equal(await readLiveTask('relative',now),null);
  add('wrong','误匹配',record(-1000,'task_started'),{id:'actual'});
  const external=add('outside','不显示',record(-500,'task_started'));
  const other=path.join(home,'rollout-external.jsonl');
  fs.renameSync(external,other);
  db.prepare("UPDATE threads SET rollout_path=? WHERE id='outside'").run(other);
  add('spoof','恶意文本',record(-50,'user_message',{text:record(-50,'task_started')}));
  assert.equal(await task(),null);
});

test('cold reads cross large messages and still accept the last complete start',async t=>{
  const {add,task}=setup(t);
  const huge=record(-1800,'agent_message',{message:'A'.repeat(550000)});
  add('recent','新任务',record(-70000,'task_started')+record(-65000,'task_complete')+
    record(-64000,'agent_message',{message:'B'.repeat(490000)})+
    record(-42000,'task_started')+huge);
  assert.deepEqual(await task(),{title:'新任务',startedAt:now-42000,endedAt:null,running:true});
});

test('desktop ordinal envelopes are accepted for metadata, start and completion',async t=>{
  const {add,task}=setup(t);
  const file=add('desktop','桌面对话','');
  function line(ordinal,type,payload,at){
    return JSON.stringify({timestamp:new Date(now+at).toISOString(),ordinal,type,payload})+'\n';
  }
  fs.writeFileSync(file,line(0,'session_meta',{account_scoped:true,id:'desktop'},-5000)+
    line(1001,'event_msg',{type:'task_started',turn_id:'d'},-2000));
  assert.deepEqual(await task(),{title:'桌面对话',startedAt:now-2000,endedAt:null,running:true});
  fs.appendFileSync(file,line(1002,'event_msg',{type:'task_complete',turn_id:'d',duration_ms:2500},500));
  assert.deepEqual(await task(500),{title:'桌面对话',startedAt:now-2000,endedAt:now+500,running:false});
});
