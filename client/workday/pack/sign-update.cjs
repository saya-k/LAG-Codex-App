'use strict';
// Publisher-only tool, never shipped in the application. The Windows key file
// contains only DPAPI ciphertext for the current user, outside the git tree.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {payload,authenticate,names,manifest,parse}=require('../update-release.cjs');
const secretDir='D:\\CodexData\\LAG-Codex-Release';
const secret=path.join(secretDir,'update-signing.dpapi');
const publicFile=path.join(__dirname,'..','update-key.json');
function dpapi(input,method){
  if(process.platform!=='win32')throw Error('Signing is configured for the release owner’s Windows account.');
  const script='$ErrorActionPreference="Stop";Add-Type -AssemblyName System.Security;'+
    '$s=[Console]::OpenStandardInput();$buf=New-Object IO.MemoryStream;$s.CopyTo($buf);'+
    '$b=[System.Security.Cryptography.ProtectedData]::'+method+'($buf.ToArray(),$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser);'+
    '$out=[Console]::OpenStandardOutput();$out.Write($b,0,$b.Length)';
  return execFileSync(path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoLogo','-NonInteractive','-NoProfile','-Command',script],{windowsHide:true,input,timeout:20000});
}
function write(file,obj){fs.writeFileSync(file,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});}
function init(){
  if(fs.existsSync(publicFile)||fs.existsSync(secret))throw Error('Key already exists; do not replace a published trust root.');
  const pair=crypto.generateKeyPairSync('ed25519');
  const spki=pair.publicKey.export({format:'der',type:'spki'}).toString('base64');
  const raw=pair.privateKey.export({format:'der',type:'pkcs8'});
  try{
    const encrypted=dpapi(raw,'Protect');
    const check=dpapi(encrypted,'Unprotect');
    try{if(!raw.equals(check))throw Error('DPAPI roundtrip failed');}finally{check.fill(0);}
    fs.mkdirSync(secretDir,{recursive:true,mode:0o700});
    fs.writeFileSync(secret,encrypted,{flag:'wx',mode:0o600});
    write(publicFile,{spki});
  }finally{raw.fill(0);}
  console.log('Created and verified a per-user publisher key. Only update-key.json is public.');
}
function sign(dir,notesPath){
  const version=require('../package.json').version;
  const key=require('../update-key.json').spki;
  if(!parse(version))throw Error('Invalid version');
  const notes=fs.readFileSync(notesPath,'utf8').replace(/^\uFEFF/,'').trim();
  const assets={};
  for(const [platform,name] of Object.entries(names)){
    const file=path.join(dir,name),st=fs.lstatSync(file);
    if(!st.isFile()||st.size<1024*1024||st.size>512*1024*1024)throw Error('Invalid installer '+name);
    const sha256=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const sums=fs.readFileSync(path.join(dir,'SHA256SUMS.txt'),'utf8').trim().split(/\r?\n/);
    if(!sums.includes(sha256+'  '+name))throw Error('Installer differs from reviewed checksums: '+name);
    assets[platform]={name,sha256,size:st.size};
  }
  const doc={schema:1,version,notes,assets};
  const raw=dpapi(fs.readFileSync(secret),'Unprotect');
  try{
    const sk=crypto.createPrivateKey({key:raw,format:'der',type:'pkcs8'});
    doc.signature=crypto.sign(null,payload(doc),sk).toString('base64');
  }finally{raw.fill(0);}
  for(const platform of Object.keys(names))authenticate(doc,key,platform);
  write(path.join(dir,manifest),doc);
  console.log('Signed and verified '+manifest+' for '+version);
}
if(require.main===module){
  const [action,dir,notes]=process.argv.slice(2);
  if(action==='init')init();
  else if(action==='sign'&&dir&&notes)sign(dir,notes);
  else throw Error('Usage: node pack/sign-update.cjs init | sign <release-dir> <reviewed-notes.txt>');
}
