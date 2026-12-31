'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {installed,createFollowTask,shouldLaunch,scheduler,flag}=require('../follow-task.cjs');
const app={isPackaged:true};

test('only the installed Windows work edition registers desktop follow',async()=>{
  const base='C:\\Users\\Example 用户\\AppData\\Local';
  const exe=base+'\\Programs\\OpenTokenMonitorWork\\LAG Codex.exe';
  assert.equal(installed(app,exe,base,'win32'),true);
  assert.equal(installed({},exe,base,'win32'),false);
  for(const other of [exe+'.old',exe.replace('Work',''),exe.replace('Example','Other'),'D:\\portable\\LAG Codex.exe'])
    assert.equal(installed(app,other,base,'win32'),false);
  assert.equal(installed(app,exe,base,'darwin'),false);
  let runs=0;
  const task=createFollowTask(app,{supported:false,run:()=>++runs});
  await task.sync(true); await task.sync(false);
  assert.equal(runs,0);assert.equal(task.ready(),false);
});

test('settings and uninstall only remove this application action; task failures disable automatic exit',async()=>{
  let result='on'; const calls=[];
  const task=createFollowTask(app,{supported:true,run:async value=>{
    calls.push(value);
    if(result==='denied')throw Error('denied');
    return result;
  }});
  assert.equal(task.ready(),false);
  await task.sync(true);assert.equal(task.ready(),true);
  for(const code of ['denied','disabled','unknown']){
    result=code;
    const pending=task.sync(true);assert.equal(task.ready(),false);
    await pending;assert.equal(task.ready(),false);assert.ok(task.notice());
  }
  result='denied';await task.sync(false);assert.match(task.notice(),/删除/);
  result='off';await task.sync(false);assert.equal(task.notice(),'');
  assert.deepEqual(calls,[true,true,true,true,false,false]);
  const cleanup=fs.readFileSync(path.join(__dirname,'../integration.cjs'),'utf8');
  assert.match(cleanup,/if\(mode==='--workday-detach'\)\{\s+await require\('.\/follow-task.cjs'\).createFollowTask\(app\).sync\(false\)/);
});

test('a late registration cannot undo a subsequent opt-out',async()=>{
  let unblock;const hits=[];
  const task=createFollowTask(app,{supported:true,run:yes=>{
    hits.push(yes);
    return yes?new Promise(resolve=>{unblock=resolve;}):'off';
  }});
  const one=task.sync(true);await Promise.resolve();
  const two=task.sync(false);unblock('on');
  await one;assert.equal(task.ready(),false); await two;
  assert.equal(task.ready(),false);assert.deepEqual(hits,[true,false]);
});

test('an event waits briefly for the packaged desktop, never launches after opt-out or probe error',()=>{
  let calls=0;
  const tools={supported:true,read:()=>({followCodex:true}),probe:()=>++calls===3,wait:()=>{}};
  assert.equal(shouldLaunch(app,'',tools),true);assert.equal(calls,3);
  assert.equal(shouldLaunch(app,'',{...tools,read:()=>({followCodex:false})}),false);
  assert.equal(shouldLaunch(app,'',{...tools,supported:false}),false);
  assert.equal(calls,3);
  assert.equal(shouldLaunch(app,'',{...tools,probe:()=>{throw Error('no access');}}),false);
  assert.equal(shouldLaunch(app,'',tools),false);assert.equal(calls,35);
});

test('registration is a visible, least-privilege, create-only app action for Codex desktop events',()=>{
  for(const part of ['OpenAI.Codex_2p2nqsd0c76g0!App','openai.codex_2p2nqsd0c76g0!App','EventID=201',
    flag,'$action.Path=$exe','LogonType=3','RunLevel=0','Hidden=$false','MultipleInstances=2',
    'RegisterTaskDefinition($taskName,$d,2,$id,$null,3)','if ($job) {ours $job}'])assert.ok(scheduler.includes(part),part);
  const entry=fs.readFileSync(path.join(__dirname,'../entry.cjs'),'utf8');
  assert.ok(entry.includes(flag));assert.match(entry,/shouldLaunch\(app,profile\)/);
  const src=fs.readFileSync(path.join(__dirname,'../lifecycle.cjs'),'utf8');
  assert.ok(src.includes("args?.includes('"+flag+"')"));
});
