'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),os=require('node:os');
const {DatabaseSync}=require('node:sqlite');
const {modelHistory,lastQuota}=require('../archives.cjs');
const {readToday}=require('../today.cjs');

const now=Date.parse('2020-12-29T12:00:00Z');
const at='2020-12-29T03:00:00Z';
const reset=now/1000+3600;
const head=id=>({type:'session_meta',payload:{id}});
const turn=(model,effort)=>({type:'turn_context',payload:{model,effort}});
const event=(total,last,timestamp=at,limits)=>({
  type:'event_msg',timestamp,payload:{
    type:'token_count',rate_limits:limits,info:total==null?null:{
      total_token_usage:{total_tokens:total},last_token_usage:{total_tokens:last}
    }
  }
});
const window=(minutes,used)=>({window_minutes:minutes,used_percent:used,resets_at:reset});
const week={limit_id:'codex',primary:window(10080,13)};
const line=x=>JSON.stringify(x)+'\n';
function source(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'local-insights-'));
  const dir=path.join(home,'sessions');
  fs.mkdirSync(dir);
  t.after(()=>{
    for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));
    fs.rmdirSync(dir);
    for(const name of fs.readdirSync(home))fs.unlinkSync(path.join(home,name));
    fs.rmdirSync(home);
  });
  function write(name,events,packed=false){
    const file=path.join(dir,'rollout-2020-12-29-'+name+'.jsonl'+(packed?'.zst':''));
    const data=Buffer.from(events.map(line).join(''));
    fs.writeFileSync(file,packed?zlib.zstdCompressSync(data):data);
    return file;
  }
  return {home,write};
}

test('turn changes apply to subsequent deltas only across midnight, repeats, resets and appends',async t=>{
  const {home,write}=source(t);
  const file=write('a',[head('a'),turn('gpt-a','high'),event(210,10,'2020-12-28T15:59:59Z'),
    event(250,3,'2020-12-28T16:00:00Z'),turn('gpt-a','ultra'),event(250,3),event(270,20),
    {type:'turn_context',payload:{model:'gpt-b',reasoning_effort:'medium'}},event(90,5)]);
  write('b',[head('b'),turn('gpt-a','ultra'),event(15,15)],true);
  const first=await readToday(home,now);
  assert.deepEqual(first.models,[
    {model:'gpt-a',effort:'high',tokens:40},
    {model:'gpt-a',effort:'ultra',tokens:35},
    {model:'gpt-b',effort:'medium',tokens:5}
  ]);
  const context=turn('gpt-c');
  context.payload.instructions='private'.repeat(90000);
  const data=line(context);
  fs.appendFileSync(file,data.slice(0,481));
  assert.deepEqual((await readToday(home,now)).models,first.models);
  fs.appendFileSync(file,data.slice(481)+line(event(101,11))+line(turn())+line(event(105,4)));
  const next=await readToday(home,now);
  assert.deepEqual(next.models[2],{model:'gpt-c',effort:'',tokens:11});
  assert.deepEqual(next.models[4],{model:'',effort:'',tokens:4});
  assert.equal(next.models.reduce((v,r)=>v+r.tokens,0),next.total);
  assert.ok(!JSON.stringify(next).includes('private'));
});

test('Codex quota can refresh without a delta and ignores unrelated limits, invalid values and future days',async t=>{
  const {home,write}=source(t);
  const latest='2020-12-29T05:00:00Z';
  const file=write('a',[head('a'),event(40,40,at,week),event(40,40,latest,{
    limit_id:'codex',primary:window(300,0),secondary:window(10080,100),credits:'private'
  }), event(null,null,'2020-12-29T07:00:00Z',{...week,limit_id:'premium'}),
  event(40,40,'2020-12-29T08:00:00Z',{primary:window(300,-90),secondary:window(0,13)}),
  event(40,40,'2020-12-29T09:00:00Z',{primary:{...window(300,12),resets_at:1}}),
  event(40,40,'2020-12-29T16:00:00Z',week)]);
  write('b',[head('b'),event(null,null,'2020-12-29T04:00:00Z',week)]);
  assert.deepEqual((await readToday(home,now)).quota,{
    at:Date.parse(latest),windows:[{minutes:300,usedPercent:0,resetsAt:reset*1000},
      {minutes:10080,usedPercent:100,resetsAt:reset*1000}]
  });
  const newer='2020-12-29T11:00:00Z';
  fs.appendFileSync(file,line(event(null,null,newer,week)));
  const refreshed=await readToday(home,now);
  assert.equal(refreshed.total,40);
  assert.deepEqual(refreshed.quota,{
    at:Date.parse(newer),windows:[{minutes:10080,usedPercent:13,resetsAt:reset*1000}]
  });
});

test('archive history covers previous 29 local days, respects canonical packed copies and retains last weekly snapshot',async t=>{
  const {home,write}=source(t);
  const yesterday='2020-12-28T15:59:59Z';
  const file=write('canonical',[head('a'),turn('gpt-a','low'),event(16,16,'2020-11-29T15:59:59Z'),
    event(30,14,'2020-11-29T16:00:00Z'),turn('gpt-a','medium'),event(90,60,yesterday,week),
    event(120,30,'2020-12-28T16:00:00Z')],true);
  write('copy',[head('a'),turn('wrong','low'),event(999,999,yesterday)]);
  write('b',[head('b'),turn('gpt-a','medium'),event(5,5,yesterday)]);
  const db=new DatabaseSync(path.join(home,'state_5.sqlite'));
  try{
    db.exec('CREATE TABLE threads(id TEXT,rollout_path TEXT)');
    db.prepare("INSERT INTO threads VALUES('a',?)").run(file.slice(0,-4));
  }finally{db.close()}
  assert.deepEqual(await modelHistory(home,now),[
    {date:'2020-11-30',models:[{model:'gpt-a',effort:'low',tokens:14}]},
    {date:'2020-12-28',models:[{model:'gpt-a',effort:'medium',tokens:65}]}
  ]);
  assert.deepEqual(lastQuota(),{
    at:Date.parse(yesterday),windows:[{minutes:10080,usedPercent:13,resetsAt:reset*1000}]
  });
  const next=await modelHistory(home,Date.parse('2020-12-29T16:00:00Z'));
  assert.deepEqual(next.map(r=>r.date),['2020-12-28','2020-12-29']);
  assert.equal(next[1].models[0].tokens,30);
});
