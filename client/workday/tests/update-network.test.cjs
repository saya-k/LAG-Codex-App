'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {Readable}=require('node:stream');
const crypto=require('node:crypto');
const {systemFetch}=require('../update-network.cjs');
const {repo,names,manifest,payload,latest,latestSigned,signed}=require('../update-release.cjs');

// Exercise the real release reader without Electron, sockets or an installation.
function transport(...steps){
  const calls=[];
  const fetch=systemFetch({request(options){
    const step=steps.shift();
    const req=new EventEmitter();
    const call={options,headers:{},followed:false,aborted:false};
    calls.push(call);
    req.setHeader=(name,value)=>{call.headers[name.toLowerCase()]=value};
    req.followRedirect=()=>{call.followed=true};
    req.abort=()=>{if(!call.aborted){call.aborted=true;req.emit('abort')}};
    req.end=()=>queueMicrotask(()=>step(req));
    return req;
  }});
  return {calls,fetch};
}
const redirect=to=>req=>{
  req.emit('redirect',302,'GET',to,{location:[to]});
  // Electron may report the cancelled automatic hop after the manual event.
  req.emit('error',Error('Redirect was cancelled'));
};
const timeout=req=>req.emit('error',Error('net::ERR_CONNECTION_TIMED_OUT'));
const respond=bytes=>req=>{
  const body=Readable.from([bytes.subarray(0,9),bytes.subarray(9)]);
  body.statusCode=200;
  body.headers={'content-length':[String(bytes.length)]};
  req.emit('response',body);
};
const cdn='https://release-assets.githubusercontent.com/example/manifest';
function check(fetch,tamper=false,direct=false){
  const pair=crypto.generateKeyPairSync('ed25519');
  const publicKey=pair.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const assets={};
  for(const [platform,name] of Object.entries(names))assets[platform]={name,size:1,sha256:'a'.repeat(64)};
  const doc={schema:1,version:'0.63.1-work.11',notes:'更新',assets};
  doc.signature=crypto.sign(null,payload(doc),pair.privateKey).toString('base64');
  if(tamper)doc.notes='edited after signing';
  const bytes=Buffer.from(JSON.stringify(doc));
  const proof={name:manifest,size:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
  const info={version:doc.version,bin:assets.win32,proof};
  const mock=fetch(respond(bytes));
  const signal=new AbortController().signal;
  return {...mock,result:direct?latestSigned(mock.fetch,signal,publicKey,'win32'):signed(mock.fetch,info,signal,publicKey,'win32')};
}

test('shortcut uses only the canonical tag and existing CDN, no API call, no automatic redirects',async()=>{
  const start=repo+'latest/download/'+manifest;
  const pinned=repo+'download/workday-v0.63.1-work.11/'+manifest;
  const {calls,result}=check(reply=>transport(redirect(pinned),redirect(cdn),reply),false,true);
  assert.equal((await result).version,'0.63.1-work.11');
  assert.deepEqual(calls.map(c=>c.options.url),[start,pinned,cdn]);
  for(const {options,followed} of calls){
    assert.equal(options.redirect,'manual');
    assert.equal(options.credentials,'omit');
    assert.equal(options.partition,'lag-release-check');
    assert.equal(followed,false);
  }
});
test('shortcut respects transport cancellation, authentication, rate limits and redirect budget',async()=>{
  const {calls,result}=check(reply=>transport(redirect(cdn),reply),true,true);
  await assert.rejects(result,/Signature mismatch/);
  assert.equal(calls.length,2);
  const looping=check(()=>transport(...Array(4).fill(redirect(cdn))),false,true);
  await assert.rejects(looping.result,/Too many redirects/);
  assert.equal(looping.calls.length,4);
  const limited=check(()=>transport(req=>req.emit('response',Object.assign(Readable.from([]),{statusCode:429,headers:{}}))),false,true);
  await assert.rejects(limited.result,{code:'UPDATE_LIMIT'});
  const controller=new AbortController();
  const waiting=transport(()=>{});
  const pending=latestSigned(waiting.fetch,controller.signal,'unused','darwin');
  controller.abort();
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(waiting.calls.length,1);
  assert.equal(waiting.calls[0].aborted,true);
});
test('manual CDN redirect and one connection retry preserve signed bytes and request privacy',async()=>{
  const {calls,result}=check(reply=>transport(redirect(cdn),timeout,reply));
  assert.equal((await result).version,'0.63.1-work.11');
  assert.deepEqual(calls.map(c=>c.options.url),[repo+'download/workday-v0.63.1-work.11/'+manifest,cdn,cdn]);
  for(const {options,headers,followed} of calls){
    assert.equal(options.method,'GET');
    assert.equal(options.partition,'lag-release-check');
    assert.equal(options.redirect,'manual');
    assert.equal(options.credentials,'omit');
    assert.equal(options.cache,'no-store');
    assert.equal(followed,false);
    assert.deepEqual(headers,{accept:'application/octet-stream','user-agent':'LAG-Codex'});
  }
});
test('a feed redirect is rejected and an untrusted CDN never receives a second request',async()=>{
  const feed=transport(redirect(cdn));
  await assert.rejects(latest(feed.fetch,new AbortController().signal));
  const asset=check(()=>transport(redirect('https://example.test/not-github')));
  await assert.rejects(asset.result,/Untrusted CDN/);
  for(const {calls} of [feed,asset]){
    assert.equal(calls.length,1);
    assert.equal(calls[0].followed,false);
  }
});
test('a correct transport digest never causes retries of an invalid publisher signature',async()=>{
  const {result,calls}=check(reply=>transport(reply),true);
  await assert.rejects(result,/Signature mismatch/);
  assert.equal(calls.length,1);
});
test('GitHub rate limits are reported separately without an automatic retry',async()=>{
  for(const statusCode of [403,429]){
    const headers=statusCode===403?{'x-ratelimit-remaining':['0']}:{};
    const {fetch,calls}=transport(req=>req.emit('response',Object.assign(Readable.from([]),{statusCode,headers})));
    await assert.rejects(latest(fetch,new AbortController().signal),{code:'UPDATE_LIMIT',status:statusCode});
    assert.equal(calls.length,1);
  }
});
test('connection retries are bounded and user cancellation stops the pending request',async()=>{
  const failed=transport(timeout,timeout);
  await assert.rejects(latest(failed.fetch,new AbortController().signal));
  assert.equal(failed.calls.length,2);
  const waiting=transport(()=>{});
  const controller=new AbortController();
  const pending=latest(waiting.fetch,controller.signal);
  await new Promise(resolve=>setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending);
  assert.equal(waiting.calls.length,1);
  assert.equal(waiting.calls[0].aborted,true);
});
