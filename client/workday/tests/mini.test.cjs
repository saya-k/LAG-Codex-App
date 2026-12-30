'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {week,elapsed}=require('../mini.js');
const {createMini,fit}=require('../mini-window.cjs');

test('mini shows the latest unexpired weekly bucket only, never the session allowance',()=>{
  const make=(at,minutes,usedPercent)=>({at,windows:[{minutes,usedPercent,resetsAt:500}]});
  const prior=make(20,10080,23.5);
  assert.equal(week({prior},100),'76.5%');
  assert.equal(week({prior},500),'—');
  assert.equal(week({quota:make(10,10080,80),prior},100),'76.5%');
  assert.equal(week({quota:make(40,300,2),prior},100),'—');
  assert.equal(week({quota:make(40,10080,100)},100),'0%');
  assert.equal(week(null),'—');
});
test('timer tracks only this turn and freezes on completion',()=>{
  const task={startedAt:1000,running:true};
  assert.equal(elapsed(task,0),'00:00');
  assert.equal(elapsed(task,66000),'01:05');
  assert.equal(elapsed(task,3662000),'01:01:01');
  assert.equal(elapsed({...task,running:false,endedAt:66000},3662000),'01:05');
  assert.equal(elapsed(null),'—');
});
test('native glass owns the Windows mini outline, transparent surfaces inherit the platform radius',()=>{
  const css=fs.readFileSync(path.join(__dirname,'../preferences.css'),'utf8');
  assert.match(css,/html\.wd-mini\.is-windows:not\(\.system-glass-disabled\),\s*html\.wd-mini\.is-windows:not\(\.system-glass-disabled\) body\s*\{\s*border-radius:\s*0;/);
  const bar=css.match(/html\.wd-mini #wdMini\s*\{([^}]+)\}/)?.[1];
  assert.match(bar,/border-radius:\s*inherit;/);
  assert.match(bar,/border:\s*none;/);
  assert.match(css,/html\.wd-mini\.native-liquid-glass #wdMini\s*\{\s*background:\s*transparent;/);
});
test('update details expand the mini bar even during resize; a required update blocks collapse',async()=>{
  class Node extends EventTarget{
    classes=new Set();
    classList={toggle:(k,v)=>v?this.classes.add(k):this.classes.delete(k)};
    append(){}
    cloneNode(){return new Node()}
    setAttribute(k,v){this[k]=v}
    hasAttribute(k){return Object.hasOwn(this,k)}
  }
  const root=new Node(),logo=new Node(),calls=[];
  const document=Object.assign(new Node(),{
    documentElement:root,body:new Node(),hidden:true,
    querySelector:()=>logo,createElement:()=>new Node()
  });
  let resolve;
  const window=Object.assign(new EventTarget(),{document,workday:{
    mini(enabled){calls.push(enabled);return enabled?new Promise(r=>{resolve=r}):false;}
  }});
  const settle=()=>new Promise(r=>setImmediate(r));
  const enter=()=>logo.dispatchEvent(Object.assign(new Event('dblclick'),{button:0}));
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../mini.js'),'utf8'),{window,clearTimeout,clearInterval});
  await settle();
  enter();
  window.dispatchEvent(new Event('workday-expand'));
  resolve(true);
  await settle();
  assert.deepEqual(calls,[undefined,true,false]);
  assert.equal(root.classes.has('wd-mini'),false);
  enter();
  resolve(true);
  await settle();
  assert.equal(root.classes.has('wd-mini'),true);
  root.setAttribute('data-wd-required','');
  window.dispatchEvent(new Event('workday-expand'));
  await settle();
  enter();
  assert.deepEqual(calls,[undefined,true,false,true,false]);
  assert.equal(root.classes.has('wd-mini'),false);
});
test('native resize preserves the original size, carries drag displacement and clamps to the monitor',()=>{
  const original={x:10,y:30,width:340,height:650};
  let box={...original},max=true,restoreCount=0,writes=0;
  const area={x:0,y:0,width:1280,height:800};
  const win={getBounds:()=>({...box}),isDestroyed:()=>false,isMaximized:()=>false,
    isMaximizable:()=>max,setMaximizable:on=>max=on,setBounds:b=>{box=b;},
    webContents:{getZoomFactor:()=>1},setResizable(){},setMinimumSize(){},setMaximumSize(){}};
  const mini=createMini({widget:()=>win,area:()=>area,stopSaving(){},saveSoon(){writes++;},
    applySettings(){restoreCount++;},restoreWindow:(w,b)=>w.setBounds(b)});
  for(let i=0;i<3;i++){
    assert.equal(mini.set(true),true);
    assert.equal(mini.active(win),true);
    assert.equal(mini.set(),true);
    assert.equal(box.height,46);
    assert.equal(max,false);
    assert.equal(writes,i);
    assert.equal(mini.set(false),false);
    assert.deepEqual(box,original);
    assert.equal(max,true);
    assert.equal(restoreCount,i+1);
  }
  mini.set(true);
  box.x+=35;box.y=750;
  mini.set(false);
  assert.deepEqual(box,{...original,x:45,y:150});
  assert.equal(fit(original,{x:-1280,y:0,width:1280,height:800}).x,-340);
});
