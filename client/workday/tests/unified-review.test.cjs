'use strict';
// Synthetic devices, clocks, storage and transport only. No Electron or real service.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createConnector,makeVault,postWith}=require('../company/connector.cjs');
const {isEnterprise}=require('../company/setup.cjs');
const {installCompanyBridge}=require('../company-bridge.cjs');
const documentURL=pathToFileURL(path.resolve(__dirname,'../../src/electron/renderer/index.html')).href;
const tick=()=>new Promise(done=>setImmediate(done));
function scratch(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lag-review-fixture-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
function harness(t,options={}){
  const h={state:options.admin||'pending',value:structuredClone(options.value??null),events:[],dialogs:[],choice:0,
    now:Date.UTC(2026,11,30,6),handlers:{},widget:{isDestroyed:()=>false},wait:0};
  const device='DEMO-WORKSTATION';
  const identity=()=>({device,user:'DEMO',os:'test',version:'example',details:true});
  const reader={
    deviceLabel(){h.events.push('label');return device},
    identity(){h.events.push('identity');return identity()},
    async read(span,details,fromDate){
      h.events.push('read');
      assert.ok(details&&span>=1&&span<=30);
      return {at:h.now,identity:identity(),days:[{date:fromDate,total:5,projects:[]}]};
    }
  };
  const vault=options.vault||{
    read(){return structuredClone(h.value)},
    write(v){if(options.veto)throw Error('fixture storage unavailable');h.value=structuredClone(v)}
  };
  const post=async(action,body,token,signal)=>{
    signal.throwIfAborted();
    h.events.push(action);
    assert.match(token,/^[0-9a-f]{64}$/);
    if(action==='register'){
      assert.deepEqual(Object.keys(body).sort(),['id','label']);
      assert.equal(body.label,device);
      return h.register?h.register(body):{id:body.id,state:h.state};
    }
    if(action==='claim'){
      assert.equal(h.state,'approved');
      return h.claim?h.claim(body):{id:body.id};
    }
    if(action==='ingest'){
      if(h.state==='revoked')throw Object.assign(Error('test revocation'),{code:'REVOKED'});
      assert.equal(h.state,'approved');
    }else assert(['withdraw','disconnect'].includes(action));
    return {ok:true};
  };
  h.service=createConnector({reader,vault,managed:options.managed??true,install:true,post,
    clock:()=>h.now,setTimer:(_cb,ms)=>{h.wait=ms;return null},clearTimer:()=>{}});
  const electron={dialog:{async showMessageBox(parent,opts){
    assert.equal(parent,h.widget);h.dialogs.push(opts);return {response:h.choice};
  }}};
  h.stop=installCompanyBridge({electron,widget:()=>h.widget,connect:()=>h.service,
    action:(key,handler)=>h.handlers[key]=handler});
  t.after(h.stop);
  h.send=(key,input,url=documentURL)=>h.handlers['company-'+key](input,{senderFrame:{url}});
  h.request=async()=>{h.choice=1;assert.equal(await h.send('request'),true);await tick()};
  return h;
}
test('unified: only a packaged Windows opt-in artifact supports enrollment',async t=>{
  for(const mode of ['review-v1','optin-review-v1','unrecognized']){
    const dir=scratch(t);
    fs.writeFileSync(path.join(dir,'package.json'),JSON.stringify({lagCompanyMode:mode}));
    const app={isPackaged:true,getAppPath:()=>dir};
    assert.equal(isEnterprise(app),process.platform==='win32'&&mode==='optin-review-v1');
    assert.equal(isEnterprise({...app,isPackaged:false}),false);
  }
  const h=harness(t,{managed:false});h.choice=1;
  assert.equal(await h.send('request'),false);
  assert.deepEqual(h.events,[]);
});
test('unified: no first-launch registration; legacy files remain unread and unchanged',async t=>{
  const folder=scratch(t);
  for(const f of ['lag-company-v1.bin','lag-company-store-v1.bin'])fs.writeFileSync(path.join(folder,f),'fixture');
  let decrypts=0;
  const storage={isEncryptionAvailable:()=>true,decryptString:()=>{decrypts++;throw Error('legacy')},
    encryptString:()=>Buffer.from('fixture-new')};
  const h=harness(t,{vault:makeVault(folder,storage)});
  await h.service.sync();const s=await h.send('status');
  assert.equal(s.phase,'local');assert.match(s.issue,/旧版/);
  assert.deepEqual(h.events,[]);assert.equal(decrypts,0);
  await h.request();
  assert.equal(decrypts,0);
  for(const f of ['lag-company-v1.bin','lag-company-store-v1.bin'])assert.equal(fs.readFileSync(path.join(folder,f),'utf8'),'fixture');
  assert.equal(fs.readFileSync(path.join(folder,'lag-company-optin-v1.bin'),'utf8'),'fixture-new');
});
test('unified: native consent defaults to local, no admin actions or renderer-supplied consent',async t=>{
  const h=harness(t);
  assert.deepEqual(Object.keys(h.handlers).sort(),['company-disconnect','company-pause','company-request','company-status']);
  await assert.rejects(h.send('request',undefined,'https://example.invalid/'),/unsupported sender/);
  assert.equal(await h.send('request',{consent:true,server:'https://example.invalid/'}),false);
  assert.equal(await h.send('request'),null);
  assert.equal(h.dialogs.length,1);
  const [d]=h.dialogs;
  assert.equal(d.defaultId,0);assert.equal(d.cancelId,0);
  for(const item of ['stats.yzclab.cn','设备名','管理员核准','标题','30 天','暂停','退出'])assert.ok(d.detail.includes(item));
  assert.equal(h.value,null);assert.deepEqual(h.events,[]);
  for(const action of ['approve','pair','invite','requests','../claim','https://example.invalid/']){
    await assert.rejects(()=>postWith(null)(action,{},'a'.repeat(64)),{code:'invalid'});
  }
});
test('unified: one consent yields one minimal request; pending restart preserves its short reference',async t=>{
  const h=harness(t);h.choice=1;
  await Promise.all([h.send('request'),h.send('request')]);await tick();
  assert.equal(h.dialogs.length,1);assert.deepEqual(h.events,['label','register']);
  const status=await h.send('status');
  assert.equal(status.phase,'pending');assert.match(status.deviceRef,/^[0-9A-F]{8}$/);
  assert.equal(status.deviceRef,h.value.id.slice(0,8).toUpperCase());
  assert(!JSON.stringify(status).includes(h.value.token));
  assert.equal(h.value.optedIn,true);assert.equal(h.value.consentAt,h.now);
  h.stop();
  const next=harness(t,{value:h.value});await tick();
  assert.equal((await next.send('status')).deviceRef,status.deviceRef);
  assert.deepEqual(next.events,['register']);
  assert.equal(await next.send('request'),false);
});
test('unified: unsafe storage, invalid scope or missing consent block registration and reporting',async t=>{
  const h=harness(t);await h.request();
  for(const options of [{veto:true},{value:{...h.value,scope:'old'}},{value:{...h.value,optedIn:false}},
    {value:{...h.value,consentAt:null}},{vault:makeVault(scratch(t),{isEncryptionAvailable:()=>false})}]){
    const b=harness(t,options);b.choice=1;await tick();
    assert.equal(await b.send('request'),false);await b.service.sync();
    assert.deepEqual(b.events.filter(x=>x!=='label'),[]);
  }
});
test('unified: no usage until approval AND claim; pause and disconnect take effect',async t=>{
  const h=harness(t);await h.request();
  h.state='approved';h.claim=()=>({id:'wrong'});
  await h.service.sync();await tick();
  assert.deepEqual(h.events,['label','register','register','identity','claim']);
  assert.equal((await h.send('status')).connected,false);
  h.claim=null;await h.service.sync();await tick();
  assert.deepEqual(h.events.slice(-5),['register','identity','claim','read','ingest']);
  assert.equal(h.wait,300000);
  assert.equal((await h.send('status')).connected,true);
  assert.equal(await h.send('pause',true),true);
  h.events=[];h.now+=300000;await h.service.sync();assert.deepEqual(h.events,[]);
  const paused=harness(t,{value:h.value,admin:'approved'});await tick();
  assert.deepEqual(paused.events,[]);assert.equal((await paused.send('status')).paused,true);
  assert.equal(await h.send('pause',false),null);assert.deepEqual(h.events,[]);
  h.choice=0;assert.equal(await h.send('pause',false),true);await tick();
  assert.deepEqual(h.events,['register','identity','claim','read','ingest']);
  assert.equal(await h.send('disconnect'),true);
  assert.equal(h.events.at(-1),'disconnect');assert.equal(h.value.phase,'stopped');
  const next=harness(t,{value:h.value});await tick();assert.deepEqual(next.events,[]);
});
test('unified: restored consent checks the server before reading; rejected and revoked states stay local',async t=>{
  const h=harness(t,{admin:'approved'});await h.request();h.stop();
  assert.equal(h.value.phase,'connected');
  const restart=harness(t,{value:h.value,admin:'revoked'});await tick();
  assert.deepEqual(restart.events,['register']);
  assert.equal((await restart.send('status')).phase,'revoked');
  for(const state of ['rejected','revoked']){
    const fresh=harness(t,{admin:state});await fresh.request();
    assert.equal(fresh.value.phase,state);assert.deepEqual(fresh.events,['label','register']);
    const next=harness(t,{value:fresh.value});await tick();assert.deepEqual(next.events,[]);
    assert.equal(await next.send('request'),false);
  }
});
test('unified: withdrawal races cannot lead to a claim or a late report',async t=>{
  for(const phase of ['register','claim']){
    const h=harness(t,{admin:'approved'});
    let finish;
    h[phase]=body=>new Promise(resolve=>{finish=()=>resolve({id:body.id,state:'approved'})});
    await h.request();h.choice=0;assert.equal(await h.send('disconnect'),true);
    finish();await tick();
    assert.equal(h.events.at(-1),'withdraw');
    assert(!h.events.includes('read'));assert(!h.events.includes('ingest'));assert.equal(h.value.phase,'stopped');
  }
});
