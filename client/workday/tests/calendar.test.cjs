'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const window={};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../calendar.js'),'utf8'),{window});
const {model,shiftMonth}=window.reportCalendar;
const calendar={days:['2024-02-26','2024-02-28','2024-02-29','2024-03-01','2024-03-02'].map((date,i)=>({date,count:i+1}))};
test('the strip and monthly picker only enable recorded local dates, including leap day',()=>{
  const today='2024-03-01';
  const m=model({today,date:'2024-02-28',calendar});
  assert.equal(m.prev,'2024-02-26');
  assert.equal(m.next,'2024-02-29');
  assert.equal(m.week().length,7);
  assert.equal(m.week().find(d=>d.key==='2024-02-27').level,0);
  assert.equal(m.week().filter(d=>d.selected).length,1);
  const feb=m.month('2024-02');
  assert.equal(feb.offset,3);
  assert.equal(feb.list.length,29);
  assert.equal(feb.count,3);
  assert.equal(feb.canBack,false);
  assert.equal(feb.canForward,true);
  const march=m.month('2024-03');
  assert.equal(march.count,1);
  assert.equal(march.list[1].level,0);
  assert.equal(march.canForward,false);
  assert.equal(shiftMonth('2023-12',1),'2024-01');
  assert.equal(shiftMonth('2024-01',-1),'2023-12');
});
test('a selected date with no records never lights up',()=>{
  const m=model({today:'2025-01-01',date:'2025-01-01',calendar:{days:[]}});
  assert.ok(m.week().every(d=>!d.level&&!d.selected));
  assert.equal(m.hasToday,false);
  assert.equal(m.prev,undefined);
  assert.equal(m.next,undefined);
});

// Exercise the actual renderer event handlers without an Electron dependency.
function surface() {
  const elements = new Map();
  class Item extends EventTarget {
    children = [];
    dataset = {};
    classList = {toggle() {}};
    style = {setProperty() {}};
    get childNodes() { return this.children; }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = items; }
    setAttribute(name,value) { this[name]=value; }
    removeAttribute(name) { delete this[name]; }
    click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
    contains() { return false; }
    set innerHTML(html) { this.firstElementChild = new Item(); }
  }
  const id = key => {
    if (!elements.has(key)) elements.set(key,new Item());
    return elements.get(key);
  };
  id('calendar').hidden=true;
  const document = Object.assign(new Item(),{
    getElementById:id, createElement:()=>new Item(), createElementNS:()=>new Item(),
    documentElement:new Item(), hidden:true
  });
  return {view:Object.assign(new Item(),{document}), id, Item};
}
const script = name => fs.readFileSync(path.join(__dirname,'../'+name+'.js'),'utf8');
const settled = () => new Promise(resolve=>setImmediate(resolve));

test('a late read, rapid navigation, empty today and a stalled read never lock the report',async()=>{
  const {view,id}=surface();
  const reads=[];
  let expire;
  view.reportCalendar=window.reportCalendar;
  view.workday={read:date=>new Promise(resolve=>reads.push({date,resolve}))};
  vm.runInNewContext(script('report'),{window:view,setTimeout(fn){expire=fn;},clearTimeout(){}});
  const respond = async n => {
    const {date,resolve}=reads[n];
    resolve({date:date||'2024-03-02',today:'2024-03-03',calendar:{...calendar,available:true},available:true,items:[],count:0});
    await settled();
  };
  await respond(0);
  const first=id('week').children[0];
  id('prev').click();
  id('prev').click();
  assert.equal(reads[1].date,'2024-03-01');
  assert.equal(reads[2].date,'2024-02-29');
  assert.equal(id('week').inert,false);
  await respond(2);
  await respond(1);
  assert.equal(id('dateText').textContent,'2024/02/29');
  assert.equal(id('week').children[0],first);
  assert.equal(id('today').disabled,false);
  id('today').click();
  await respond(3);
  id('refresh').click();
  assert.equal(reads[4].date,'2024-03-03');
  expire();
  await settled();
  assert.equal(id('dateText').textContent,'2024/03/03');
  assert.equal(id('newWork').disabled,false);
  first.click();
  await respond(5);
  assert.equal(id('dateText').textContent,'2024/02/26');
});

test('activity stays selected through a refresh, updates values, then switches and unpins',()=>{
  const {view,id,Item}=surface();
  const {upstream}=require('../../../upstream.js');
  view.TokenMonitorUsageCharts=require(upstream('src/electron/renderer/usageCharts.js'));
  vm.runInNewContext(script('usage'),{window:view,setInterval(){}});
  const days=Array.from({length:7},(_,i)=>({date:'2024-03-0'+(i+1),tokens:20*i}));
  const draw=()=>view.workdayUsage.home(new Item(),new Item(),days);
  view.workdayUsage.select('last7');
  draw();
  const cells=()=>id('homePanel').children[2].children[1];
  const detail=()=>id('homePanel').children[3].children[0].children[1].textContent;
  const chosen=cells().children[2];
  chosen.click();
  cells().dispatchEvent(new Event('pointerleave'));
  assert.match(detail(),/03\/03.*40 Token/);
  days[2].tokens=80;
  draw();
  assert.equal(chosen,cells().children[2]);
  assert.equal(chosen['aria-pressed'],'true');
  assert.match(detail(),/03\/03.*80 Token/);
  cells().children[3].click();
  assert.equal(chosen['aria-pressed'],'false');
  assert.match(detail(),/03\/04.*60 Token/);
  cells().children[3].click();
  assert.match(detail(),/峰值/);
});
