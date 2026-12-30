'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs'),zlib=require('node:zlib');
const {complete,fill,withLocalCounts}=require('../archives.cjs');
test('include archived data once, excluding parent baseline, duplicates and live today',async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'archive-test-'));
  const dir=path.join(home,'sessions');fs.mkdirSync(dir);
  const raw=path.join(dir,'rollout-2026-12-28-x.jsonl');
  const packed=raw+'.zst';
  t.after(()=>{fs.unlinkSync(raw);fs.unlinkSync(packed);fs.rmdirSync(dir);fs.rmdirSync(home)});
  const event=(date,total,delta)=>({type:'event_msg',timestamp:date+'T12:00:00Z',payload:{type:'token_count',info:{
    total_token_usage:{total_tokens:total},last_token_usage:{total_tokens:delta}}}});
  const body=[{type:'session_meta',payload:{id:'a'}},event('2026-12-28',1234,34),
    event('2026-12-28',1234,34),event('2026-12-28',1266,32),event('2026-12-29',1376,110)].map(o=>JSON.stringify(o)+'\n').join('');
  fs.writeFileSync(packed,zlib.zstdCompressSync(Buffer.from(body)));
  const now=Date.parse('2026-12-29T15:00:00Z');
  assert.deepEqual([...(await complete(home,now))],[['2026-12-28',66]]);
  fs.writeFileSync(raw,body);
  assert.deepEqual([...(await complete(home,now))],[['2026-12-28',66]]);
});
test('cold local history adds current counts once without carrying project labels',()=>{
  const today={date:'2026-12-29',total:900,projects:[{name:'private-example'}]};
  const prior=new Map([['2026-12-28',100]]);
  const merged=withLocalCounts({daily:[],deviceHistories:[]},prior,today);
  assert.deepEqual(merged.daily.map(day=>day.tokens),[100,900]);
  assert.equal(prior.size,1);
  assert.equal(JSON.stringify(merged).includes('private-example'),false);
  assert.deepEqual(withLocalCounts(merged,prior,today),merged);
});
test('native totals never decrease or double count, only missing tokens added',()=>{
  const map=new Map([['2026-12-22',19],['2026-12-23',900]]);
  const history={daily:[{date:'2026-12-22',tokens:30},{date:'2026-12-23',tokens:700,perClient:{codex:{tokens:700}}}]};
  const fixed=fill(history,map);
  assert.deepEqual(fixed.daily.map(x=>x.tokens),[30,900]);
  assert.equal(fixed.daily[1].perClient.codex.tokens,900);
  assert.equal(fixed.daily[1].perModel['归档 · 模型未标注'].tokens,200);
  assert.deepEqual(fill(fixed,map),fixed);
  assert.equal(history.daily[1].tokens,700);
});
