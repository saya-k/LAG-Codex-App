'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFile} = require('node:child_process');
const {promisify} = require('node:util');
const {createRecords} = require('../records.cjs');

const date = '2027-01-01';
const now = Date.parse('2027-01-01T01:20:00Z');
const live = {date,projects:[{name:'画册',chats:[
  {id:'private-session',title:'校对',last:now-60000,tokens:100}, {id:'zero',title:'空',tokens:0}
]}]};
const manual = {date,project:'画册',title:'校对',stage:'finish',result:'已处理',verification:'已复核',next_action:'印刷'};
const agent = {...manual,id:'event-1',work_id:'private-job',session_id:'private-session'};

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'work-records-'));
  const file = path.join(dir,'local.sqlite3'), legacy = path.join(dir,'old.sqlite3');
  const stores = [];
  const open = (extra={}) => {
    const store = createRecords({file,legacy,clock:()=>now,...extra});
    stores.push(store);
    return store;
  };
  t.after(()=>{
    for(const s of stores) s.close();
    for(const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir,f));
    fs.rmdirSync(dir);
  });
  return {file,legacy,open};
}

test('standalone activity uses one pending item per conversation per day across restarts', t=>{
  const {open,legacy}=setup(t);
  const a=open();
  assert.deepEqual(a.status(),{available:true,legacy:false,records:0});
  assert.equal(a.observe(live).added,1);
  assert.equal(a.observe(live).added,0);
  a.close();
  const b=open();
  assert.equal(b.observe(live).added,0);
  const pending=b.readDay(date);
  assert.equal(pending.items.length,1);
  const item=pending.items[0];
  assert.equal(item.source,'auto');
  assert.equal(item.status,'doing');
  assert.equal(item.result,'');
  assert.equal(item.time,'09:19');
  assert.doesNotMatch(JSON.stringify(pending),/private-session|sessionId/);
  const update=b.append({...manual,work_id:item.work_id});
  assert.ok(update.ok);
  assert.equal(update.work_id,item.work_id);
  assert.equal(b.observe(live).added,0);
  const changed=b.readDay(date);
  assert.equal(changed.items.length,1);
  assert.equal(changed.items[0].source,'manual');
  assert.equal(changed.items[0].status,'done');
  assert.equal(changed.items[0].next,'印刷');
  assert.equal(b.status().records,2);
  assert.deepEqual(b.readCalendar(date).days,[{date,count:1}]);
  assert.equal(fs.existsSync(legacy),false);
});

test('manual entries are bounded and redacted before storage, historical and append-only', t=>{
  const {open,file}=setup(t);
  const r=open({legacy:''});
  const stamp='2026-12-31';
  const entry=r.append({...manual,date:stamp,title:'校对 abc@example.test',result:'保存到 D:\\private\\file.txt；密码=123456',
    session_id:'injected',source:'agent',verification:'合格'.repeat(500)});
  assert.ok(entry.ok);
  const item=r.readDay(stamp).items[0];
  assert.equal(item.source,'manual');
  assert.ok(item.verification.length<=132);
  assert.ok(r.append({...manual,date:stamp,work_id:entry.work_id,stage:'blocked'}).ok);
  assert.equal(r.readDay(stamp).items[0].status,'blocked');
  assert.equal(r.readDay(stamp).count,2);
  assert.equal(r.readDay(date).items.length,0);
  assert.equal(r.append({...manual,work_id:entry.work_id}).ok,false);
  for (const invalid of [{date:'2027-01-02'}, {date:'2026-02-29'}, {title:''}, {stage:'correction'}, {work_id:'bad'}]){
    assert.equal(r.append({...manual,...invalid}).ok,false);
  }
  r.close();
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private|example\.test|123456|injected/);
});

test('structured submissions are idempotent, editable and tied to the right UTC+8 day', t=>{
  const {open}=setup(t);
  const a=open(),b=open();
  a.observe(live);
  const first=a.submit({...agent,stage:'begin',goal:'校对',date:'1999-03-01'});
  assert.ok(first.ok && first.recorded && !first.duplicate);
  assert.ok(b.submit(agent).duplicate);
  assert.equal(b.submit({...agent,id:'event-2'}).work_id,first.work_id);
  assert.equal(a.observe(live).added,0);
  assert.equal(a.status().records,3);
  const out=a.readDay(date);
  assert.equal(out.items.length,1);
  assert.equal(out.items[0].status,'done');
  assert.equal(out.items[0].source,'agent');
  assert.equal(out.items[0].work_id,first.work_id);
  assert.doesNotMatch(JSON.stringify(out),/private-|event-1/);
  assert.ok(a.append({...manual,work_id:first.work_id,stage:'progress'}).ok);
  assert.equal(b.readDay(date).items[0].source,'manual');
  assert.equal(b.submit({...agent,id:'event-3',stage:'finish'}).work_id,first.work_id);
  assert.equal(a.readDay(date).items.length,1);
  const c=open({clock:()=>Date.parse('2027-01-01T16:00:00Z')});
  const next='2027-01-02';
  assert.equal(c.submit({...agent,id:'event-4',stage:'begin'}).work_id,first.work_id);
  assert.equal(c.observe({...live,date:next}).added,0);
  assert.equal(c.readDay(next).items[0].status,'doing');
  assert.deepEqual(c.readCalendar(next).days,[{date,count:1},{date:next,count:1}]);
});

test('old Pw-Ai records remain read-only and supersede passive activity without double counting', t=>{
  const {open,legacy}=setup(t);
  const a=open();
  a.observe(live);
  const db=new DatabaseSync(legacy);
  try {
    db.exec('CREATE TABLE facts(seq INTEGER PRIMARY KEY,kind TEXT,local INTEGER,body TEXT)');
    const insert=db.prepare("INSERT INTO facts(kind,local,body) VALUES('work',1,?)");
    for (const stage of ['begin','finish']) insert.run(JSON.stringify({
      ...agent,stage,at:new Date(now).toISOString(),provenance:'agent_reported',tool:'codex'
    }));
  } finally {db.close()}
  const before=fs.readFileSync(legacy);
  assert.ok(a.status().legacy);
  const out=a.readDay(date);
  assert.equal(out.items.length,1);
  assert.equal(out.items[0].source,'legacy');
  assert.equal(out.items[0].status,'done');
  assert.doesNotMatch(JSON.stringify(out),/private-/);
  assert.deepEqual(a.readCalendar(date).days,[{date,count:1}]);
  assert.ok(a.append({...manual,title:'另一个项目'}).ok);
  assert.equal(a.readDay(date).items.length,2);
  assert.deepEqual(a.readCalendar(date).days,[{date,count:2}]);
  assert.deepEqual(fs.readFileSync(legacy),before);
  assert.equal(open({file:legacy}).status().available,false);
  assert.deepEqual(fs.readFileSync(legacy),before);
});

test('concurrent application and command writers converge on one report and one receipt', async t=>{
  const {open,file}=setup(t);
  const code=[
    "const {createRecords}=require(process.argv[1]);",
    "const db=createRecords({file:process.argv[2],legacy:'',clock:()=>Number(process.argv[3])});",
    "const input=JSON.parse(process.argv[4]);",
    "try {console.log(JSON.stringify(input.projects?db.observe(input):db.submit(input)))}",
    "finally {db.close()}"
  ].join('\n');
  const run = async input=>{
    const args=['--no-warnings','-e',code,require.resolve('../records.cjs'),file,String(now),JSON.stringify(input)];
    const {stdout}=await promisify(execFile)(process.execPath,args,{windowsHide:true});
    return JSON.parse(stdout);
  };
  const results = await Promise.all([agent,live,agent,live,agent,agent].map(run));
  assert.ok(results.every(r=>r.ok));
  assert.equal(results.filter(r=>r.duplicate===false).length,1);
  assert.equal(results.filter(r=>r.duplicate===true).length,3);
  const r=open();
  assert.equal(r.readDay(date).items.length,1);
  assert.equal(r.readDay(date).items[0].status,'done');
  assert.equal(r.readCalendar(date).days[0].count,1);
});

test('different local jobs in one conversation keep distinct progress, latest corrections and outcomes', t=>{
  const {open}=setup(t);
  const r=open();
  assert.ok(r.submit({...agent,stage:'finish',result:'初次提交'}).ok);
  assert.ok(r.submit({...agent,id:'other',stage:'correction',result:'重新核对'}).ok);
  const related=r.submit({...agent,id:'other2',work_id:'job-2',stage:'blocked',blocker:'等待材料'});
  assert.ok(related.ok);
  const report = r.readDay(date);
  assert.equal(report.items.length,2);
  assert.equal(report.items.find(item=>item.status==='done').result,'重新核对');
  assert.match(report.items.find(item=>item.status==='blocked').result,/等待材料/);
  assert.ok(r.submit({...agent,id:'other2',work_id:'collision'}).ok===false);
  assert.equal(r.status().records,3);
  assert.deepEqual(r.readCalendar(date).days,[{date,count:2}]);
});

test('no network or relative store paths, untrusted events cannot manufacture observations', t=>{
  const {open}=setup(t);
  for(const file of ['local.sqlite','//server.example.test/share/a.sqlite']) {
    const r=open({file});
    assert.equal(r.status().available,false);
    assert.equal(r.append(manual).ok,false);
  }
  const r=open();
  for(const id of ['',null,123,'../private','sk-private']) {
    assert.equal(r.submit({...agent,id}).ok,false);
  }
  assert.equal(r.observe({...live,date:'2026-12-31'}).ok,false);
  assert.equal(r.submit({...agent,stage:'archive'}).ok,false);
  assert.equal(r.status().records,0);
});
