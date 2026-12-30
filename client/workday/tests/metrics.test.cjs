'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {period, providers, resetLabel, detailRows, share} = require('../metrics.js');
const row = (model,effort,tokens) => ({model,effort,tokens});
const live = {date:'2026-02-04',total:115,models:[
  row('gpt-a','high',35),row('gpt-b','ultra',50),row('gpt-a','low',30)
]};

test('small model shares do not round away or show 100% for a partial share', () => {
  assert.deepEqual([0,0.02,0.75,99.9,99.96,100].map(share),['0%','<0.1%','0.8%','99.9%','>99.9%','100%']);
});

test('rank a model by all its tokens and show its most used effort first', () => {
  const p = period(live,[],null);
  assert.equal(p.totalTokens,115);
  assert.equal(p.models['gpt-a'],65);
  const details = detailRows([{key:'gpt-a',name:'gpt-a',value:65},{key:'gpt-b',name:'gpt-b',value:50}],p);
  assert.deepEqual(details[0].accordionRows.map(r=>[r.name,r.value]),[['High',35],['Low',30]]);
  assert.match(details[1].subtitle,/Ultra/);
  assert.equal(details[0].value,65);
  assert.equal(details[0].cost,undefined);
});

test('only days in the native range contribute; do not count a live day twice', () => {
  const days=[{date:'2026-02-03',tokens:28,perModel:{'gpt-a':{tokens:18},'gpt-c':{tokens:10}}},
    {date:live.date,tokens:90}];
  const history=[{date:'2026-01-01',models:[row('old','low',91)]},
    {date:'2026-02-03',models:[row('gpt-a','low',18)]},{date:live.date,models:live.models}];
  const p=period(live,history,days);
  assert.equal(p.totalTokens,143);
  assert.equal(p.models['gpt-a'],83);
  assert.equal(p.efforts.get('gpt-a')[0].value,48);
  assert.equal(p.models['gpt-c'],10);
  assert.equal(p.models.old,undefined);
  assert.equal(p.daily.at(-1).tokens,115);
  assert.equal(days.at(-1).tokens,90);
});

test('unknown counters remain explicit, with no invented effort or duplicated gap', () => {
  const p=period(null,[],[{date:'2026-01-02',tokens:19,perModel:{'gpt-x':{tokens:12},'归档 · 模型未标注':{tokens:7}}}]);
  assert.equal(p.models['模型未标注'],7);
  assert.equal(p.efforts.get('gpt-x')[0].name,'未标注');
  assert.equal(Object.values(p.models).reduce((s,n)=>s+n,0),19);
});

test('the latest Codex snapshot replaces the old one, including after a reset', () => {
  const now=Date.parse('2026-01-01T14:00Z');
  const weekly={minutes:10080,usedPercent:16,resetsAt:now+7*86400000};
  const session={minutes:300,usedPercent:100,resetsAt:now+2*3600000};
  const older={at:now-500,windows:[weekly]};
  const newer={at:now,windows:[session,weekly]};
  const [provider]=providers(newer,older,now);
  assert.equal(provider.provider,'codex');
  assert.deepEqual(provider.windows.map(w=>w.usedPercent),[100,16]);
  assert.equal(resetLabel(weekly.resetsAt),'01/08 22:00');
  assert.deepEqual(providers({at:now,windows:[session]},older,session.resetsAt),[]);
  assert.equal(providers(newer,older,session.resetsAt)[0].windows.length,1);
  assert.deepEqual(providers(null,null,now),[]);
});
