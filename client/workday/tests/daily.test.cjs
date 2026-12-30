'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createDesk,todayKey}=require('../daily.cjs');
const clock=()=>Date.parse('2026-12-31T16:20:00Z');
const stats=()=>({periods:{today:{totalTokens:1980}},historyPreview:{daily:[{date:'2026-12-31',tokens:87}]}});
const readDay=()=>({available:true,count:6,items:[{project:'产品',title:'排版',status:'done',time:'00:12',sessionId:'not-public',result:'校对完毕',verification:'预览已确认',next:'印刷'}]});
const readCalendar=()=>({available:true,days:[{date:'2026-12-31',count:1},{date:'2027-01-01',count:1}]});
const build=extra=>createDesk({clock,readDay,stats,readCalendar,...extra});

test('local day, history, minimized report and direct token count',()=>{
  const desk=build();
  assert.equal(todayKey(clock()),'2027-01-01');
  const r=desk.read();
  assert.equal(r.tokens,1980);
  assert.equal(desk.read('2026-12-31').tokens,87);
  assert.equal(desk.read('',{total:2600,date:'2027-01-01',incomplete:false}).tokens,2600);
  assert.equal(desk.read('',{total:10,date:'2027-01-01',incomplete:true}).tokens,1980);
  assert.equal(JSON.stringify(r).includes('not-public'),false);
  for(const day of ['2026-02-30','2027-01-02',null,{}])assert.throws(()=>desk.read(day));
});

test('the saved snapshot cannot be rewritten, exported under another date or reused after expiry',()=>{
  let time=clock();
  const desk=build({clock:()=>time});
  const r=desk.read();
  r.items[0].title='changed';
  const value=desk.lookup(r.date,r.revision);
  assert.equal(value.items[0].title,'排版');
  assert.equal(value.items[0].result,'校对完毕');
  assert.equal(value.items[0].verification,'预览已确认');
  assert.equal(value.items[0].next,'印刷');
  assert.equal(value.calendar,undefined);
  assert.equal(desk.send,undefined);
  assert.equal(r.to,undefined);
  assert.throws(()=>desk.lookup('2026-12-31',r.revision),/stale/);
  time+=1800001;
  assert.throws(()=>desk.lookup(r.date,r.revision),/stale/);
});

test('opens latest actual report and does not export empty or unavailable dates',()=>{
  const prior=readCalendar().days[0];
  const desk=build({readCalendar:()=>({available:true,days:[prior]})});
  assert.equal(desk.read().date,prior.date);
  for(const available of [true,false]){
    const empty=build({readCalendar:()=>({available,days:[]}),readDay:()=>({available,items:[],count:0})});
    const r=empty.read();
    assert.equal(r.date,todayKey(clock()));
    assert.throws(()=>empty.lookup(r.date,r.revision),/empty/);
  }
});
