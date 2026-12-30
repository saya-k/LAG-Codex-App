'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const crypto=require('node:crypto');
const {createUpdates}=require('../updates.cjs');
const {payload,names,manifest,compare,page,repo,parse}=require('../update-release.cjs');
const key=crypto.generateKeyPairSync('ed25519');
const publicKey=key.publicKey.export({format:'der',type:'spki'}).toString('base64');
const latest='https://api.github.com/repos/saya-k/LAG-Codex-App/releases/latest';
const fixed='https://github.com/saya-k/LAG-Codex-App/releases/latest/download/LAG-Codex-update.json';
const redirected=location=>new Response(null,{status:302,headers:{location}});
const missing=()=>new Response(null,{status:404});
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const binary=Buffer.from('isolated sample, not executable');
const item=(name,b)=>({name,size:b.length,sha256:hash(b)});
function release(version='0.63.1-work.11',mutate=()=>{}){
  const tag_name='workday-v'+version;
  const doc={schema:1,version,notes:'修复迷你窗\n更新说明',assets:{}};
  for(const [k,v] of Object.entries(names))doc.assets[k]=item(v,binary);
  doc.signature=crypto.sign(null,payload(doc),key.privateKey).toString('base64');
  mutate(doc);
  const text=Buffer.from(JSON.stringify(doc));
  const assets=[...Object.values(doc.assets),item(manifest,text)].map(({name,size,sha256})=>({
    name,size,digest:'sha256:'+sha256,state:'uploaded',browser_download_url:repo+'download/'+tag_name+'/'+name
  }));
  const data={tag_name,draft:false,prerelease:false,html_url:page(version),body:'更新',assets};
  return {data,text};
}
function fixture(t,options={}){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'lag 更新-'));
  const history=[],requests=[],pages=[],jobs=[];
  const holder={feed:release(),quit:0};
  const view={isVisible:()=>true,isMinimized:()=>false,isDestroyed:()=>false};
  const args={profile,version:'0.63.1-work.10',platform:'win32',offline:false,widget:()=>view,publicKey,
    installer:{canInstall:()=>true,handoff:async job=>jobs.push(job)},quit:()=>holder.quit++,
    onChange:state=>history.push(state),shell:{openExternal:async link=>pages.push(link)},
    fetchImpl:async(link,opts)=>{
      requests.push([link,opts]);
      if(link===fixed&&holder.direct)return holder.direct();
      if(link===latest)return Response.json(holder.feed.data);
      if(link.endsWith('/'+manifest))return new Response(holder.feed.text);
      if(holder.download)return holder.download(link,opts);
      return new Response(binary);
    },...options};
  const updates=createUpdates(args);
  t.after(()=>{updates.stop();fs.rmSync(profile,{recursive:true,force:true})});
  return {updates,history,requests,pages,jobs,view,holder,args,profile};
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const interval=12*60*60*1000;
function timers(t){
  t.mock.timers.enable({apis:['Date','setTimeout'],now:Date.UTC(2026,11,30)});
  return async delay=>{t.mock.timers.tick(delay);await flush();};
}
test('new release host preserves the original signed product and pins downloads to the app repository',async t=>{
  const base='https://github.com/saya-k/LAG-Codex-App/releases/';
  assert.equal(repo,base);
  for(const platform of Object.keys(names)){
    const {updates,requests,pages,jobs,holder}=fixture(t,{platform,version:'0.63.1-work.15'});
    holder.feed=release('0.63.1-work.16');
    const doc=JSON.parse(holder.feed.text);
    assert.equal(JSON.parse(payload(doc)).product,'saya-k/LAG-Codex');
    assert.equal((await updates.check()).canInstall,true);
    await updates.openRelease();
    await updates.install();
    assert.deepEqual(pages,[base+'tag/workday-v0.63.1-work.16']);
    assert.deepEqual(requests.map(([url])=>url),[fixed,base+'download/workday-v0.63.1-work.16/'+names[platform]]);
    assert.equal(jobs.length,1);
  }
});
test('numeric versions and stable workday tags only',()=>{
  assert.ok(compare('0.63.1-work.10','0.63.1-work.9')>0);
  assert.ok(compare('2.0.0','1.5.0-work.999')>0);
  assert.ok(compare('0.64.0-work.1','0.63.1-work.10')>0);
  for(const bad of ['2.0','02.0.0','0.63.1-work.010','2.0.0-work.1\x0a','1.0.1/evil','1.0.2-beta','v1.2.3'])assert.equal(parse(bad),null);
});
test('check is public and bounded, no install on discovery, only confirmed GitHub page',async t=>{
  const {updates,requests,pages,jobs,holder}=fixture(t);
  const u=await updates.check();
  assert.equal(u.phase,'available');
  assert.equal(u.show,false);
  assert.equal(u.current,'0.63.1-work.10');
  assert.equal(u.version,'0.63.1-work.11');
  assert.equal(u.notes,'修复迷你窗\n更新说明');
  assert.equal(u.required,false);
  assert.equal(u.canInstall,true);
  assert.equal(requests.length,1);
  const [url,opts]=requests[0];
  assert.equal(url,fixed);
  assert.equal(opts.redirect,'manual');
  assert.equal(opts.credentials,'omit');
  assert.equal(opts.body,undefined);
  assert.equal(opts.signal.aborted,false);
  assert.deepEqual(Object.keys(opts.headers).sort(),['Accept','User-Agent']);
  assert.equal(opts.headers['User-Agent'],'LAG-Codex');
  assert.equal(jobs.length+pages.length,0);
  await updates.openRelease();
  assert.deepEqual(pages,[holder.feed.data.html_url]);
  assert.equal(updates.cancel().phase,'cancelled');
  assert.equal(updates.state().available,true);
  assert.equal(jobs.length,0);
});
test('current, older and unrelated releases cannot force a lock or install',async t=>{
  for(const version of ['0.63.1-work.10','0.63.1-work.9','0.63.0-work.199']){
    const {updates,holder}=fixture(t);
    holder.feed=release(version);
    assert.equal((await updates.check()).phase,'current');
    assert.equal(updates.locked(),false);
  }
  for(const patch of [{draft:true},{prerelease:true},{tag_name:'corp/v0.64.0'},{tag_name:'workday-v0.63.1-work.010'},
    {html_url:'https://example.test/'},{assets:[release().data.assets[1]]},
    ...[{size:0},{size:Infinity},{digest:null},{state:'starter'},{browser_download_url:'https://example.test/'}]
      .map(o=>({assets:[{...release().data.assets[0],...o}]}))]){
    const {updates,holder,jobs}=fixture(t);
    holder.direct=missing;
    Object.assign(holder.feed.data,patch);
    assert.equal((await updates.check()).phase,'error');
    await updates.install();
    assert.equal(jobs.length,0);
    assert.equal(updates.locked(),false);
  }
});
test('only verified packages reach the installer on either platform; no renderer-picked arguments',async t=>{
  for(const platform of ['win32','darwin']){
    const {updates,jobs,history,holder,profile}=fixture(t,{platform});
    await updates.check();
    holder.download=async url=>url.includes('github.com/')?
      new Response(null,{status:302,headers:{Location:'https://release-assets.githubusercontent.com/example'}}):new Response(binary);
    await Promise.all([updates.install('/untrusted'),updates.install()]);
    assert.equal(jobs.length,1);
    assert.equal(path.basename(jobs[0].file),names[platform]);
    assert.equal(path.dirname(path.dirname(jobs[0].file)),path.join(profile,'updates'));
    assert.deepEqual(fs.readFileSync(jobs[0].file),binary);
    assert.equal(jobs[0].sha256,hash(binary));
    assert.ok(history.some(s=>s.phase==='downloading'));
    assert.equal(history.at(-1).phase,'installing');
    assert.equal(holder.quit,1);
  }
});
test('bad signature, version or SHA, incomplete or unsigned release never runs or blocks the user',async t=>{
  for(const mutate of [d=>d.notes='tamper',d=>d.version='5.0.0',d=>d.signature='x',d=>d.assets.win32.sha256='b'.repeat(64),null]){
    const {updates,jobs,holder}=fixture(t);
    holder.feed=release('2.0.0',mutate||(()=>{}));
    if(!mutate){holder.direct=missing;holder.feed.data.assets.pop();}
    const status=await updates.check();
    assert.equal(status.required,false);
    assert.equal(status.canInstall,false);
    if(!mutate)assert.equal(status.available,true);
    await updates.install();
    assert.equal(jobs.length+holder.quit,0);
  }
});
test('invalid download, unexpected host or helper failure retain original version and clean partial files',async t=>{
  for(const download of [()=>new Response('truncated'),()=>new Response(Buffer.alloc(binary.length)),
    ()=>new Response(Buffer.alloc(binary.length+1)),()=>new Response(null,{status:302,headers:{Location:'https://example.test/exe'}}),
    ()=>new Response(null,{status:302,headers:{Location:'http://objects.githubusercontent.com/file'}}),null]){
    const {updates,jobs,holder,profile,args}=fixture(t);
    if(!download)args.installer.handoff=async()=>{throw Error('failure')};
    holder.download=download;
    await updates.check();
    assert.equal((await updates.install()).phase,'error');
    assert.equal(jobs.length+holder.quit,0);
    assert.deepEqual(fs.readdirSync(path.join(profile,'updates')),[]);
  }
});
test('failed registration preflight rejects before network transfer, successful retry can install',async t=>{
  const {profile,updates,requests,jobs,holder,args}=fixture(t);
  await updates.check();
  const count=requests.length;
  args.installer.preflight=async info=>{
    assert.equal(info.version,args.version);
    throw Object.assign(Error('private path'),{code:'UPDATE_PATH',stage:'REG_VERSION'});
  };
  const state=await updates.install();
  assert.equal(requests.length,count);
  assert.match(state.message,/登记版本.*REG_VERSION/);
  assert.doesNotMatch(state.message,/不可写|private/);
  assert.equal(jobs.length+holder.quit,0);
  const log=JSON.parse(fs.readFileSync(path.join(profile,'last-update-error.json'),'utf8'));
  assert.deepEqual(log,{at:log.at,from:args.version,to:state.version,code:'UPDATE_PATH',stage:'REG_VERSION'});
  args.installer.preflight=async()=>{};
  await updates.install();
  assert.equal(jobs.length,1);assert.equal(holder.quit,1);
});
test('cancel during preflight never starts a transfer or quits',async t=>{
  const {updates,holder,args,requests}=fixture(t);
  let done;
  args.installer.preflight=()=>new Promise(resolve=>{done=resolve});
  await updates.check();
  const count=requests.length;
  const task=updates.install();
  updates.cancel();done();
  assert.equal((await task).phase,'cancelled');
  assert.equal(requests.length,count);assert.equal(holder.quit,0);
});
test('helper mismatch, write refusal, and security failures are distinct and fail closed',async t=>{
  for(const [code,stage,want] of [['UPDATE_PATH','PARENT_PID',/父进程/],['EPERM','HELPER',/系统不允许/],
    ['UPDATE_INVALID','HELPER',/复核/],['UPDATE_PATH','invalid:/private',/路径校验/]]){
    const {updates,holder,profile,args}=fixture(t);
    await updates.check();
    args.installer.handoff=async()=>{throw {code,stage}};
    const state=await updates.install();
    assert.match(state.message,want);assert.doesNotMatch(state.message,/不可写|private/);
    assert.equal(holder.quit,0);assert.deepEqual(fs.readdirSync(path.join(profile,'updates')),[]);
  }
});
test('cancel aborts an active transfer and keeps the version and notes for a later retry',async t=>{
  const {updates,holder,profile,jobs}=fixture(t);
  await updates.check();
  let ready;
  const begun=new Promise(resolve=>{ready=resolve});
  holder.download=(_url,{signal})=>new Promise((_,reject)=>{
    signal.addEventListener('abort',()=>reject(Error('abort')));ready();
  });
  const task=updates.install();
  await begun;
  updates.cancel();
  const got=await task;
  assert.equal(got.phase,'cancelled');
  assert.equal(got.available,true);
  assert.equal(got.show,false);
  assert.equal(jobs.length+holder.quit,0);
  assert.deepEqual(fs.readdirSync(path.join(profile,'updates')),[]);
  holder.download=null;
  await updates.install();
  assert.equal(holder.quit,1);
});
test('a verified major gate remains after cancel/restart/downgrade/offline even with optional alerts off',async t=>{
  const tick=timers(t);
  const {updates,args,holder}=fixture(t,{version:'1.0.0-work.2'});
  holder.feed=release('2.0.0-work.1');
  updates.setEnabled(false);
  await tick(11000);
  assert.ok(updates.locked());
  assert.equal(updates.cancel().required,true);
  updates.stop();
  const next=createUpdates({...args,fetchImpl:async()=>{throw Error('offline')}});
  assert.ok(next.state().required);
  assert.equal((await next.check()).required,true);
  next.stop();
  holder.feed=release('1.0.0-work.3');
  const prior=createUpdates(args);
  assert.equal((await prior.check()).required,true);
  prior.stop();
  const done=createUpdates({...args,version:'2.0.0-work.1'});
  assert.equal(done.locked(),false);done.stop();
});
test('automatic alerts wait for visibility, honor cooldown, and cancel suppresses only the offered version',async t=>{
  const tick=timers(t);
  const {updates,requests,view,holder,args}=fixture(t);
  view.isVisible=()=>false;
  updates.setEnabled(true);
  await tick(11000);assert.equal(requests.length,0);
  view.isVisible=()=>true;
  await tick(60000);assert.equal(updates.state().show,true);
  updates.cancel();updates.stop();
  const next=createUpdates(args);t.after(()=>next.stop());
  next.setEnabled(true);
  await tick(interval-1);assert.equal(requests.length,1);
  await tick(1);assert.equal(requests.length,2);assert.equal(next.state().show,false);
  holder.feed=release('0.63.1-work.12');
  await tick(interval);assert.equal(next.state().show,true);
  next.setEnabled(false);await tick(interval);
  assert.equal(next.state().show,false);
});
test('manual requests are coalesced, visibility and local policy prevent unintended installation',async t=>{
  const {updates,requests,pages,view,jobs}=fixture(t);
  updates.setEnabled(false);
  const [first,second]=await Promise.all([updates.check(),updates.check()]);
  assert.deepEqual(first,second);
  await updates.check();
  assert.equal(requests.length,1);
  assert.deepEqual(pages,[]);
  view.isVisible=()=>false;
  await updates.install();assert.deepEqual(jobs,[]);
  const other=fixture(t,{installer:{canInstall:()=>false}});
  const manual=await other.updates.check();
  assert.equal(manual.available,true);
  assert.equal(manual.canInstall,false);
});
test('migration rechecks one stale no-offer cache then honors the normal cooldown',async t=>{
  const tick=timers(t);
  const {args,profile,requests,holder}=fixture(t);
  fs.writeFileSync(path.join(profile,'workday-release.json'),JSON.stringify({local:args.version,checkedAt:Date.now()}));
  holder.feed=release(args.version);
  const first=createUpdates(args);
  first.setEnabled(true);
  await tick(11000);
  assert.equal(first.state().phase,'current');
  first.stop();
  const next=createUpdates(args);
  t.after(()=>next.stop());
  next.setEnabled(true);
  await tick(11000);
  assert.equal(requests.length,1);
});
test('only unavailable fixed endpoints fall back to API discovery and signed, pinned assets',async t=>{
  for(const direct of [missing,()=>new Response(null,{status:503}),
    ()=>{throw Object.assign(Error('unavailable'),{code:'UPDATE_HTTP',status:410})},
    ()=>{throw Error('net::ERR_CONNECTION_RESET')},()=>{throw TypeError('fetch failed')}]){
    const {updates,requests,holder}=fixture(t);
    holder.direct=direct;
    const state=await updates.check();
    assert.equal(state.canInstall,true);
    assert.equal(state.notes,'修复迷你窗\n更新说明');
    assert.deepEqual(requests.map(([url])=>url),[fixed,latest,holder.feed.data.assets.at(-1).browser_download_url]);
    assert.equal(requests[1][1].redirect,'error');
    assert.equal(requests[0][1].signal,requests[2][1].signal);
  }
  for(const mutate of [data=>data.assets.at(-1).digest='sha256:'+'c'.repeat(64),
    data=>data.assets.push(data.assets.at(-1)),data=>data.assets[0].size++]){
    const {updates,holder}=fixture(t);
    holder.direct=missing;mutate(holder.feed.data);
    assert.equal((await updates.check()).phase,'error');
    assert.equal(updates.state().canInstall,false);
  }
});
test('no API retry for unsigned, malformed, oversized, rate-limited, or untrusted responses',async t=>{
  const good=release().text;
  const tag=repo+'download/workday-v0.63.1-work.11/'+manifest;
  for(const direct of [
    ()=>new Response(release(undefined,d=>{delete d.signature}).text),
    ()=>new Response(release(undefined,d=>{d.notes='edited'}).text),
    ()=>new Response(release(undefined,d=>{d.assets.darwin.name='wrong.dmg'}).text),
    ()=>new Response('<html>private</html>'),()=>new Response(Buffer.concat([good,Buffer.alloc(32769,32)])),
    ()=>new Response(good,{headers:{'content-length':String(good.length+1)}}),
    ()=>new Response(null,{status:429}),()=>new Response(null,{status:403,headers:{'retry-after':'60'}}),
    ()=>{throw Error('net::ERR_CERT_AUTHORITY_INVALID')},
    ...[tag+'?x',tag+'#fragment',tag.replace('saya-k','foreign'),tag.replace('.11/','.011/'),
       tag.replace('LAG-Codex-App/','LAG-Codex/'),tag.replace(manifest,names.win32),tag.replace('/download/','/../releases/download/'),
       tag.replace('https:','http:'),'https://release-assets.githubusercontent.com.evil.test/file',
       'https://evil.test@objects.githubusercontent.com/file','https://objects.githubusercontent.com:8443/file',
       latest,fixed].map(url=>()=>redirected(url))
  ]){
    const {updates,holder,requests,jobs}=fixture(t);
    holder.direct=direct;
    const state=await updates.check();
    assert.equal(state.phase,'error');assert.equal(state.canInstall,false);
    await updates.install();
    assert.deepEqual(requests.map(([url])=>url),[fixed]);
    assert.equal(jobs.length,0);
  }
});
test('a signed manifest must match the exact redirect tag; CDN cannot send a request back to GitHub',async t=>{
  const tag=repo+'download/workday-v2.0.0/'+manifest;
  const cdn='https://objects.githubusercontent.com/x';
  for(const first of [tag,cdn]){
    const calls=[];
    const {updates}=fixture(t,{fetchImpl:async link=>{
      calls.push(link);
      return link===fixed?redirected(first):link===cdn?redirected(tag):new Response(release().text);
    }});
    assert.equal((await updates.check()).phase,'error');
    assert.deepEqual(calls,[fixed,first]);
    assert.equal(updates.locked(),false);
  }
});
test('trusted optional offer survives stale, unverified and unavailable feeds across restart',async t=>{
  const {updates,holder,args,profile}=fixture(t);
  holder.feed=release('0.63.1-work.14');
  await updates.check();updates.stop();
  const cache=path.join(profile,'workday-release.json');
  const saved=fs.readFileSync(cache,'utf8');
  for(const stale of [release(),release(args.version),release('0.63.1-work.15',d=>{delete d.signature}),null]){
    holder.feed=stale||release('0.63.1-work.16');
    if(!stale){holder.direct=missing;holder.feed.data.assets.pop();}
    const next=createUpdates(args);
    const result=await next.check();
    next.stop();
    assert.equal(result.phase,'error');
    assert.equal(result.version,'0.63.1-work.14');assert.equal(result.canInstall,true);
    assert.equal(fs.readFileSync(cache,'utf8'),saved);
  }
});
test('check errors identify a timeout, rate limit, or signature mismatch without showing private URLs',async t=>{
  const timeout=fixture(t);
  const check=createUpdates({...timeout.args,fetchImpl:(url,opts)=>{
    if(url===latest)return timeout.args.fetchImpl(url,opts);
    throw Error('net::ERR_TIMED_OUT private');
  }});
  t.after(()=>check.stop());
  assert.match((await check.check()).message,/获取更新清单超时/);
  assert.doesNotMatch(check.state().message,/private/);
  const limit=fixture(t,{fetchImpl:async()=>{throw Object.assign(Error('private'),{code:'UPDATE_LIMIT'})}});
  assert.match((await limit.updates.check()).message,/请求次数/);
  const bad=fixture(t);
  bad.holder.feed=release(undefined,doc=>{doc.notes='changed'});
  assert.match((await bad.updates.check()).message,/签名验证失败/);
  assert.equal(bad.updates.state().canInstall,false);
});
test('offline test mode, oversized responses, failed requests and late completions cannot leak or notify',async t=>{
  const {updates,requests}=fixture(t,{offline:true});
  assert.equal((await updates.check()).message,'当前环境不检查更新。');
  assert.equal(requests.length,0);
  for(const fetchImpl of [async()=>{throw Error('private');},
    async()=>new Response('private',{status:429}),
    async()=>new Response('<script>private</script>'),
    async()=>new Response(JSON.stringify({...release().data,body:'private'.repeat(100000)}))]){
    const {updates}=fixture(t,{fetchImpl});
    const result=await updates.check();
    assert.equal(result.phase,'error');
    assert.doesNotMatch(result.message,/private/);
  }
  let resolve;
  const late=fixture(t,{fetchImpl:async()=>new Promise(r=>{resolve=r})});
  const pending=late.updates.check();
  late.updates.stop();
  resolve(Response.json(release().data));
  await pending;
  assert.equal(late.history.length,1);
});
