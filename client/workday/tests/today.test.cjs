'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const {DatabaseSync}=require('node:sqlite');
const {readToday}=require('../today.cjs');

const now=Date.parse('2020-12-29T12:00:00Z');
const meta=(id,parent)=>({type:'session_meta',payload:{id,parent_thread_id:parent}});
const event=(total,last,timestamp='2020-12-29T03:00:00Z')=>({
  type:'event_msg',timestamp,payload:{type:'token_count',info:{
    total_token_usage:{total_tokens:total},last_token_usage:{total_tokens:last}
  }}
});
function fixture(t,withIndex=true){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'workday-today-'));
  const sessions=path.join(home,'sessions'),archive=path.join(home,'archived_sessions');
  fs.mkdirSync(sessions);fs.mkdirSync(archive);
  t.after(()=>{
    for(const dir of [sessions,archive]){
      for(const file of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,file));
      fs.rmdirSync(dir);
    }
    for(const file of fs.readdirSync(home))fs.unlinkSync(path.join(home,file));
    fs.rmdirSync(home);
  });
  function edit(callback){
    const db=new DatabaseSync(path.join(home,'state_5.sqlite'));
    try{callback(db)}finally{db.close()}
  }
  if(withIndex)edit(db=>db.exec(
    'CREATE TABLE threads(id TEXT,name TEXT,project_id TEXT,cwd TEXT,rollout_path TEXT);'+
    'CREATE TABLE projects(id TEXT,name TEXT);'+
    'CREATE TABLE thread_spawn_edges(child_thread_id TEXT,parent_thread_id TEXT);'
  ));
  function rollout(name,records,packed=false){
    const file=path.join(packed?archive:sessions,'rollout-2020-12-29-'+name+'.jsonl'+(packed?'.zst':''));
    const data=Buffer.from(records.map(x=>JSON.stringify(x)+'\n').join(''));
    fs.writeFileSync(file,packed?zlib.zstdCompressSync(data):data);
    return file;
  }
  return {home,edit,rollout};
}

test('first metadata, canonical archive, repeated counters and nested agents count exactly once',async t=>{
  const {home,edit,rollout}=fixture(t);
  const canonical=rollout('not-the-thread-id',[
    meta('a'),meta('ignore-me'),event(112,12),event(112,12),event(130,7),
    {type:'response_item',payload:{type:'message',text:'must not be returned'}}
  ],true);
  rollout('another-copy',[meta('a'),event(999,999)]);
  rollout('b',[meta('b'),event(25,25)]);
  rollout('c',[meta('c'),event(37,37)]);
  rollout('agent',[meta('agent'),event(204,4)]);
  rollout('child',[meta('child','agent'),event(98,8)]);
  edit(db=>{
    db.exec("INSERT INTO projects VALUES('p','设计'),('q','运营');"+
      "INSERT INTO threads VALUES('b','同名','p','elsewhere',NULL),('c','调研','q','private-folder',NULL);"+
      "INSERT INTO thread_spawn_edges VALUES('agent','a');");
    db.prepare("INSERT INTO threads VALUES('a','同名','p','private-folder',?)").run(canonical.slice(0,-4));
  });
  const result=await readToday(home,now);
  assert.deepEqual(result,{date:'2020-12-29',total:104,incomplete:false,models:[{model:'',effort:'',tokens:104}],quota:null,projects:[
    {name:'设计',total:67,chats:[{title:'同名',tokens:42},{title:'同名',tokens:25}]},
    {name:'运营',total:37,chats:[{title:'调研',tokens:37}]}
  ]});
  edit(db=>db.exec("UPDATE threads SET name='新标题' WHERE id='a'"));
  assert.equal((await readToday(home,now)).projects[0].chats[0].title,'新标题');
});

test('incremental growth, split records, resets, midnight in China, truncation and deletion',async t=>{
  const {home,edit,rollout}=fixture(t);
  edit(db=>db.exec("INSERT INTO threads VALUES('a',NULL,NULL,'D:/private/2020-12-29/codex',NULL)"));
  const file=rollout('a',[meta('a'),event(121,21,'2020-12-28T15:59:59Z'),event(137,1,'2020-12-28T16:00:00Z')]);
  assert.deepEqual((await readToday(home,now)).projects,[
    {name:'2020-12-29 · codex',total:16,chats:[{title:'对话 1',tokens:16}]}
  ]);
  const data=JSON.stringify(event(163,26))+'\n';
  fs.appendFileSync(file,data.slice(0,32));
  assert.equal((await readToday(home,now)).total,16);
  fs.appendFileSync(file,data.slice(32)+JSON.stringify(event(30,4))+'\n');
  const results=await Promise.all([readToday(home,now),readToday(home,now)]);
  assert.deepEqual(results.map(x=>x.total),[46,46]);
  fs.appendFileSync(file,JSON.stringify(event(65,5,'2020-12-29T16:00:00Z'))+'\n');
  const tomorrow=now+86400000;
  assert.equal((await readToday(home,now)).total,46);
  assert.equal((await readToday(home,tomorrow)).total,35);
  rollout('a',[meta('a'),event(20,2,'2020-12-29T17:00:00Z')]);
  assert.equal((await readToday(home,tomorrow)).total,2);
  fs.unlinkSync(file);
  assert.deepEqual(await readToday(home,tomorrow),{date:'2020-12-30',total:0,projects:[],models:[],quota:null,incomplete:false});
});

test('a minimal desktop index retains POSIX project names and grouping without reading prompt-derived fields',async t=>{
  const {home,rollout,edit}=fixture(t,false);
  edit(db=>{
    db.exec('CREATE TABLE threads(id TEXT,cwd TEXT,rollout_path TEXT,title TEXT,first_user_message TEXT)');
    const add=db.prepare("INSERT INTO threads VALUES(?,?,NULL,'must not leak','must not leak')");
    add.run('a','/Users/Sample A/项目 A/包装 01');
    add.run('b','/Users/Sample A/项目 A/包装 01');
    add.run('c','/Users/Sample A/2020-12-29/codex');
  });
  rollout('a',[meta('a'),event(50,50)]);
  rollout('b',[meta('b'),event(30,30)]);
  rollout('c',[meta('c'),event(12,12)]);
  rollout('child',[meta('child','c'),event(5,5)]);
  const result=await readToday(home,now);
  assert.equal(result.total,97);
  assert.deepEqual(result.projects.map(p=>[p.name,p.total,p.chats.length]),[['包装 01',80,2],['2020-12-29 · codex',17,1]]);
  assert.doesNotMatch(JSON.stringify(result),/must not leak|Sample A|\/Users/);
});

test('missing index or invalid file returns partial, anonymized results without creating the database',async t=>{
  const {home,rollout}=fixture(t,false);
  rollout('malformed',[event(100,100)]);
  rollout('valid',[meta('private-id'),event(12,12)]);
  assert.deepEqual(await readToday(home,now),{
    date:'2020-12-29',total:12,incomplete:true,models:[{model:'',effort:'',tokens:12}],quota:null,
    projects:[{name:'未分类项目',total:12,chats:[{title:'对话 1',tokens:12}]}]
  });
  assert.equal(fs.existsSync(path.join(home,'state_5.sqlite')),false);
  for(const dir of ['relative','//invalid/home']){
    assert.deepEqual(await readToday(dir,now),{date:'2020-12-29',total:0,projects:[],models:[],quota:null,incomplete:true});
  }
});
