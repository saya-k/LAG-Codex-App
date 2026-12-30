'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createOptions}=require('../options.cjs');
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'local-pref-'));
  t.after(()=>{for(const file of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,file));fs.rmdirSync(dir);});
  return dir;
}
test('local options: all three lifecycle switches default on and layouts are checked',async t=>{
  const db=createOptions(fixture(t));
  for (const key of ['autoStart','followCodex','closeToTray','autoUpdate']) assert.equal(db.read()[key],true);
  for(const patch of [{refreshSeconds:3},{folder:os.tmpdir()},{order:[]},{hidden:['projects','quota','models']},
    {hidden:['quota','models','activity','trend']},{hidden:['models','models']},{autoStart:1},{smtp:true}])
    await assert.rejects(db.update(patch));
  assert.equal(db.read().refreshSeconds,15);
});
test('serialize changes and reload, only the folder picker may set a local path',async t=>{
  const dir=fixture(t),db=createOptions(dir);
  const first=db.update({order:[...db.read().order].reverse(),refreshSeconds:30},async()=>{});
  await Promise.all([first,db.update({hidden:['quota'],recording:false})]);
  await db.update({folder:dir},null,true);
  const value=createOptions(dir).read();
  assert.equal(value.order[0],'trend');
  assert.equal(value.refreshSeconds,30);
  assert.equal(value.recording,false);
  assert.deepEqual(value.hidden,['quota']);
  assert.equal(value.folder,dir);
  await assert.rejects(db.update({autoStart:false},async()=>{throw Error('not available');}));
  assert.equal(db.read().autoStart,true);
});
test('first launch is claimed once; restarting never resets a saved opt-out',async t=>{
  const dir=fixture(t), first=createOptions(dir), concurrent=createOptions(dir);
  assert.equal(first.initialize(),true);
  assert.equal(first.initialize(),false);
  assert.equal(concurrent.initialize(),false);
  assert.equal(createOptions(dir).initialize(),false);
  const off={autoStart:false,followCodex:false,closeToTray:false,autoUpdate:false};
  await first.update(off);
  const restored=createOptions(dir);
  assert.equal(restored.initialize(),false);
  for(const k of Object.keys(off))assert.equal(restored.read()[k],false);
});
test('existing or damaged settings never count as first launch',t=>{
  const dir=fixture(t), file=path.join(dir,'workday-options.json');
  for(const text of ['{"autoStart":false,"followCodex":false,"closeToTray":false}','{bad']){
    fs.writeFileSync(file,text);
    const db=createOptions(dir);
    assert.equal(db.initialize(),false);
    assert.equal(db.read().autoStart,false);
    assert.equal(db.read().followCodex,false);
    assert.equal(db.read().autoUpdate,text!=='{bad');
    assert.equal(fs.readFileSync(file,'utf8'),text);
  }
});
