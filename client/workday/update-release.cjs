'use strict';
// The public GitHub feed is discovery, not authority to replace a local app.
// Require a separate publisher signature bound to version, platform, size,
// digest and notes. When using the legacy API, match its asset metadata too.
const {createPublicKey,verify,createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const repo='https://github.com/saya-k/LAG-Codex-App/releases/';
const api='https://api.github.com/repos/saya-k/LAG-Codex-App/releases/latest';
const names={win32:'LAG-Codex-Setup.exe',darwin:'LAG-Codex-macOS-universal.dmg'};
const manifest='LAG-Codex-update.json';
const fixed=repo+'latest/download/'+manifest;
const maxBytes=512*1024*1024;
const maxManifest=32768;
function parse(value){
  if(typeof value!=='string'||value.length>60)return null;
  const m=/^(\d+)\.(\d+)\.(\d+)(?:-work\.(\d+))?$/.exec(value);
  if(!m||m[0]!==value)return null;
  const parts=[m[1],m[2],m[3],m[4]??'0'];
  return parts.every(s=>Number.isSafeInteger(+s)&&String(+s)===s)?parts.map(Number):null;
}
function compare(a,b){
  const x=parse(a),y=parse(b);
  if(!x||!y)throw Error('Invalid version');
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])return x[i]>y[i]?1:-1;
  return 0;
}
const tag=v=>'workday-v'+v;
const url=(v,name)=>repo+'download/'+tag(v)+'/'+name;
const page=v=>repo+'tag/'+tag(v);
function validSize(size,max){return Number.isSafeInteger(size)&&size>0&&size<=max;}
function digest(x){return typeof x==='string'&&x.length===64&&/^[a-f0-9]+$/.test(x);}
function asset(data,v,name,max){
  const matches=data.assets?.filter(a=>a?.name===name);
  const a=matches?.[0];
  if(matches?.length!==1||a.state!=='uploaded'||!validSize(a.size,max)||
    typeof a.digest!=='string'||!a.digest.startsWith('sha256:')||!digest(a.digest.slice(7))||
    a.browser_download_url!==url(v,name))return null;
  return {name,size:a.size,sha256:a.digest.slice(7)};
}
// Only display bounded plain text; no release HTML, links, or executable markup.
function plain(text){
  return typeof text==='string'?text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'')
    .replace(/!\[.*?\]\(.*?\)/g,'').replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*|^\s*#+\s*/gm,'')
    .split('\n').filter(s=>!s.trim().startsWith('|')).join('\n').trim().slice(0,2400):'';
}
function candidate(data,current,platform){
  const t=data?.tag_name;
  const v=typeof t==='string'&&t.startsWith('workday-v')?t.slice(9):'';
  if(!parse(v)||data.draft!==false||data.prerelease!==false||data.html_url!==page(v)||
     !Object.hasOwn(names,platform)||!Array.isArray(data.assets))throw Error('Not a stable LAG release');
  if(compare(v,current)<=0)return null;
  const bin=asset(data,v,names[platform],maxBytes);
  if(!bin)throw Error('Missing platform');
  const proof=asset(data,v,manifest,maxManifest);
  if(!proof&&data.assets.some(a=>a?.name===manifest))throw Error('Invalid manifest metadata');
  return {version:v,notes:plain(data.body),bin,proof};
}
// This product ID is part of the signed bytes, not the GitHub repository name.
// Keep it stable so installed clients can verify the same release on either host.
function payload(doc){
  if(doc?.schema!==1||!parse(doc.version)||typeof doc.notes!=='string'||doc.notes.length>2400||!doc.notes.trim())
    throw Error('Bad manifest');
  const assets={};
  for(const key of Object.keys(names)){
    const entry=doc.assets?.[key];
    if(!entry||entry.name!==names[key]||!validSize(entry.size,maxBytes)||!digest(entry.sha256))
      throw Error('Missing or invalid signed asset');
    assets[key]={name:names[key],size:entry.size,sha256:entry.sha256};
  }
  return Buffer.from(JSON.stringify({product:'saya-k/LAG-Codex',schema:1,version:doc.version,assets,notes:doc.notes}));
}
function authenticate(doc,publicKey,platform,expected){
  if(!Object.hasOwn(names,platform))throw Error('Unknown platform');
  const message=payload(doc);
  const key=createPublicKey({key:Buffer.from(publicKey,'base64'),format:'der',type:'spki'});
  if(key.asymmetricKeyType!=='ed25519'||typeof doc.signature!=='string'||doc.signature.length!==88||
    Buffer.from(doc.signature,'base64').toString('base64')!==doc.signature||
    !verify(null,message,key,Buffer.from(doc.signature,'base64')))throw Error('Signature mismatch');
  const bin=doc.assets[platform];
  if(!bin||(expected&&(doc.version!==expected.version||bin.sha256!==expected.bin.sha256||bin.size!==expected.bin.size)))
    throw Error('Feed differs from signed release');
  return {version:doc.version,notes:plain(doc.notes),bin,doc};
}
async function read(response,max,exact,onChunk,signal){
  if(response.status!==200||!response.body)throw Error('HTTP error');
  const length=response.headers.get('content-length');
  if(length!==null&&(!validSize(Number(length),max)||(exact&&+length!==exact))){
    response.body.destroy?.();
    throw Error('Bad content length');
  }
  let n=0;
  for await(const chunk of response.body){
    signal.throwIfAborted();
    n+=chunk.byteLength;
    if(n>max)throw Error('Over limit');
    await onChunk(chunk,n);
  }
  if(!n||(exact&&n!==exact)||(length!==null&&n!==Number(length)))throw Error('Truncated body');
}
function headers(Accept){return {Accept,'User-Agent':'LAG-Codex'};}
async function latest(fetchImpl,signal){
  const res=await fetchImpl(api,{headers:headers('application/vnd.github+json'),redirect:'error',credentials:'omit',signal});
  if(res.redirected)throw Error('Redirected feed');
  const parts=[];
  await read(res,256*1024,null,chunk=>parts.push(chunk),signal);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
// Only a failed connection or a missing/unavailable endpoint may trigger API
// discovery. Never retry via another channel after accepting a response body,
// a rejected redirect, a rate limit or an authentication error.
function unavailable(err){
  if(err.code==='UPDATE_LIMIT')return false;
  if(err.status)return [404,408,410,500,502,503,504].includes(err.status);
  return err.name==='TimeoutError'||err.message==='fetch failed'||
    /^net::ERR_(TIMED_OUT|CONNECTION_(TIMED_OUT|RESET|CLOSED|REFUSED|FAILED|ABORTED)|NETWORK_CHANGED|NAME_NOT_RESOLVED|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED)\b/.test(err.message)||
    ['ECONNRESET','ECONNREFUSED','ENOTFOUND','ETIMEDOUT','EAI_AGAIN'].includes(err.code);
}
async function assetResponse(fetchImpl,link,signal){
  const discover=link===fixed;
  let version;
  for(let i=0;i<4;i++){
    signal.throwIfAborted();
    let response;
    try{
      response=await fetchImpl(link,{headers:headers('application/octet-stream'),redirect:'manual',credentials:'omit',signal});
    }catch(err){
      signal.throwIfAborted();
      if(discover&&unavailable(err))return null;
      throw err;
    }
    if(response.redirected)throw Error('Implicit redirect');
    if([301,302,303,307,308].includes(response.status)){
      await response.body?.cancel();
      const location=response.headers.get('location');
      // The /latest/download shortcut can resolve once to our exact tagged
      // manifest. Match the raw path, not a URL-normalized lookalike.
      if(i===0&&discover&&location?.startsWith(repo+'download/workday-v')){
        version=location.slice((repo+'download/workday-v').length).split('/')[0];
        if(!parse(version)||location!==url(version,manifest))throw Error('Untrusted release tag');
        link=location;continue;
      }
      const dest=new URL(location);
      if(dest.protocol!=='https:'||dest.username||dest.password||dest.port||
        !['release-assets.githubusercontent.com','objects.githubusercontent.com'].includes(dest.hostname)||dest.hash)throw Error('Untrusted CDN');
      link=dest.href;continue;
    }
    if(discover&&response.status!==200){
      await response.body?.cancel();
      if(unavailable(response))return null;
      const limited=response.status===429||(response.status===403&&
        (response.headers.get('x-ratelimit-remaining')==='0'||response.headers.get('retry-after')!=null));
      throw Object.assign(Error('Update HTTP error'),{status:response.status,code:limited?'UPDATE_LIMIT':'UPDATE_HTTP'});
    }
    return {response,version};
  }
  throw Error('Too many redirects');
}
async function latestSigned(fetchImpl,signal,publicKey,platform){
  const source=await assetResponse(fetchImpl,fixed,signal);
  if(!source)return null;
  const parts=[];
  await read(source.response,maxManifest,null,chunk=>parts.push(chunk),signal);
  const offer=authenticate(JSON.parse(Buffer.concat(parts).toString('utf8')),publicKey,platform);
  if(source.version&&source.version!==offer.version)throw Error('Feed differs from signed release');
  return offer;
}
async function stream(fetchImpl,version,item,signal,sink){
  // Start with our own URL, never one from the renderer or the response body.
  const {response}=await assetResponse(fetchImpl,url(version,item.name),signal);
  const hash=createHash('sha256');
  await read(response,item.size,item.size,async(chunk,n)=>{
    hash.update(chunk);await sink(chunk,n);
  },signal);
  if(hash.digest('hex')!==item.sha256)throw Error('Asset digest mismatch');
}
async function signed(fetchImpl,info,signal,publicKey,platform){
  const parts=[];
  await stream(fetchImpl,info.version,info.proof,signal,chunk=>parts.push(chunk));
  return authenticate(JSON.parse(Buffer.concat(parts).toString('utf8')),publicKey,platform,info);
}
async function discard(file){
  // Never recursively remove a directory based on update inputs.
  await fs.promises.unlink(file).catch(()=>{});
  await fs.promises.rmdir(path.dirname(file)).catch(()=>{});
}
async function download(fetchImpl,profile,info,signal,progress){
  const root=path.join(profile,'updates');
  await fs.promises.mkdir(root,{recursive:true,mode:0o700});
  const stat=await fs.promises.lstat(root);
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Invalid update directory');
  const dir=await fs.promises.mkdtemp(path.join(root,'pkg-'));
  const file=path.join(dir,info.bin.name);
  try{
    const fh=await fs.promises.open(file,'wx',0o600);
    try{
      await stream(fetchImpl,info.version,info.bin,signal,async(chunk,n)=>{
        await fh.writeFile(chunk);
        progress(Math.min(99,Math.floor(n*100/info.bin.size)));
      });
      signal.throwIfAborted();
      await fh.sync();
    }finally{await fh.close();}
    return file;
  }catch(e){await discard(file);throw e;}
}
module.exports={repo,names,manifest,parse,compare,page,candidate,payload,authenticate,latest,latestSigned,signed,download,discard};
