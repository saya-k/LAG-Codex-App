'use strict';
const {randomUUID}=require('node:crypto');
const todayKey=(ms=Date.now())=>new Date(ms+28800000).toISOString().slice(0,10);

function tokensFor(stats,date,today){
  const n=date===today?stats?.periods?.today?.totalTokens:
    stats?.historyPreview?.daily?.find(r=>r.date===date)?.tokens;
  const raw=Number.isSafeInteger(n)&&n>=0?n:null;
  const archived=date===today?null:stats?.archiveCount?.(date);
  return archived>0?Math.max(raw||0,archived):raw;
}
function validate(date,today){
  if(typeof date!=='string'||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
      new Date(date).toISOString().slice(0,10)!==date||date>today)throw Error('bad date');
  return date;
}
function createDesk({readDay,readCalendar,stats,clock=Date.now}){
  const snapshots=new Map();
  function read(d='',live=null){
    const today=todayKey(clock());
    if(d!=='')validate(d,today);
    const calendar=readCalendar(today);
    const date=d||calendar.days.at(-1)?.date||today;
    const facts=readDay(date);
    const items=facts.items.map(({project,title,status,result,verification,next,time,source,work_id})=>
      ({project,title,status,result,verification,next,time,source,work_id}));
    // A task may arrive between the calendar query and the detail query.
    const days=calendar.days.filter(day=>day.date!==date);
    if(facts.available&&items.length){
      days.push({date,count:items.length});
      days.sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
    }
    const tokens=date===today&&live?.date===date&&!live.incomplete&&Number.isSafeInteger(live.total)
      ?live.total:tokensFor(stats(),date,today);
    const revision=randomUUID();
    const value={date,today,count:facts.count,available:facts.available,items,tokens,revision};
    if(snapshots.size>=12)snapshots.delete(snapshots.keys().next().value);
    snapshots.set(revision,{value,at:clock()});
    return {...structuredClone(value),calendar:{available:calendar.available,days}};
  }
  function lookup(date,revision){
    const saved=snapshots.get(revision);
    if(!saved||saved.value.date!==date||clock()-saved.at>1800000)throw Error('stale');
    if(!saved.value.available||!saved.value.items.length)throw Error('empty');
    return saved.value;
  }
  return {read,lookup};
}
module.exports={createDesk,todayKey};
