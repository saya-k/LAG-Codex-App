'use strict';
// Windows uses the public runtime. On macOS the pinned packages are installed
// from the upstream lock in an isolated directory. Both use the same overlay.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const asar=require('@electron/asar');
const {ROOT:root,UPSTREAM_ROOT:project}=require('../../upstream.js');
const pkg=require('./package.json');

// Only reuse the public runtime dependencies. Its URLs and author refer to
// the original client, not this distribution. Keep the installed app ID.
function workManifest({dependencies,engines}){
  const {author,description,homepage,bugs,repository,license,version}=pkg;
  return {name:'open-token-monitor-work',productName:pkg.productName,
    main:'workday/entry.cjs',version,author,description,homepage,bugs,repository,license,dependencies,engines};
}
function prepare(runtime,output,brandDir){
  if(!runtime||!output||!brandDir||process.platform!=='win32'||process.arch!=='x64')throw Error('Usage: node stage.cjs <Token Monitor installation> <new output folder> <local icon folder> (Windows x64)');
  const png=fs.realpathSync(path.join(brandDir,'final.png'));
  const ico=fs.realpathSync(path.join(brandDir,'LAG.ico'));
  const data=fs.readFileSync(png);
  const dir=fs.readFileSync(ico);
  if(data.toString('hex',0,8)!=='89504e470d0a1a0a'||data[25]!==6||data.readUInt32BE(16)!==data.readUInt32BE(20)||
     dir.readUInt32LE(0)!==65536||dir.readUInt16LE(4)<3)throw Error('Need a square RGBA PNG and multi-resolution ICO');
  runtime=fs.realpathSync(runtime);output=path.resolve(output);
  if(fs.existsSync(output))throw Error('Provide a new output directory');
  const archive=path.join(runtime,'resources/app.asar');
  const meta=JSON.parse(asar.extractFile(archive,'package.json').toString());
  if(meta.version!=='0.63.1-corp.3'||meta.name!=='token-monitor'||require(path.join(project,'package.json')).version!=='0.63.1')throw Error('Mismatched release');
  fs.mkdirSync(output,{recursive:true});
  const app=path.join(output,'resources/app');
  const copy=(file,dest)=>fs.cpSync(file,dest,{recursive:true,errorOnExist:true,force:false});
  for(const file of ['chrome_100_percent.pak','chrome_200_percent.pak','d3dcompiler_47.dll','dxcompiler.dll','dxil.dll','ffmpeg.dll','icudtl.dat','libEGL.dll','libGLESv2.dll','LICENSE.electron.txt','LICENSES.chromium.html','locales','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','vk_swiftshader.dll','vk_swiftshader_icd.json','vulkan-1.dll']){
    copy(path.join(runtime,file),path.join(output,file));
  }
  const binary=pkg.productName+'.exe';
  copy(path.join(runtime,'Token Monitor.exe'),path.join(output,binary));
  fs.mkdirSync(app,{recursive:true});
  for(const entry of asar.listPackage(archive)){
    const rel=entry.replaceAll('\\','/').replace(/^\/+/,'');
    if(!rel.startsWith('node_modules/'))continue;
    if(rel.split('/').some(part=>!part||part==='.'||part==='..'||part.includes(':')))throw Error('Unexpected package path');
    const native=path.normalize(rel);
    const info=asar.statFile(archive,native);
    if(info.files)continue;
    if(info.link)throw Error('Unexpected package symlink');
    const dst=path.join(app,rel);
    fs.mkdirSync(path.dirname(dst),{recursive:true});
    fs.writeFileSync(dst,asar.extractFile(archive,native),{flag:'wx'});
  }
  for(const name of ['LICENSE','THIRD_PARTY_NOTICES.md'])copy(path.join(root,name),path.join(output,name));
  stageOverlay(app,meta,png,true);
  copy(ico,path.join(app,'assets/icon.ico'));
  execFileSync(path.join(__dirname,'node_modules/rcedit/bin/rcedit-x64.exe'),[
    path.join(output,binary),'--set-icon',ico,
    '--set-file-version','0.63.1.17','--set-product-version','0.63.1.17',
    '--set-version-string','ProductName',pkg.productName,
    '--set-version-string','InternalName',pkg.productName,
    '--set-version-string','OriginalFilename',binary,
    '--set-version-string','LegalCopyright','Copyright © 2026 saya-k (LAG Codex modifications); third-party notices included',
    '--set-version-string','CompanyName',pkg.author,
    '--set-version-string','FileDescription',pkg.productName
  ],{windowsHide:true});
  require('./pack/verify-icon.cjs').verifyIcon(path.join(output,binary),ico);
  console.log('Built from '+meta.version+' using the checked-in Electron sources: '+output);
}
function stageOverlay(app,meta,png,windowsUnified=false){
  const copy=(file,dest)=>fs.cpSync(file,dest,{recursive:true,errorOnExist:true,force:false});
  for(const name of ['src','assets','LICENSE'])copy(path.join(project,name),path.join(app,name));
  // The pinned CommonJS entry is a self-contained build. Keep its manifest
  // and license together, without bringing in dev tools or the old mailer.
  for(const file of ['dist/index.cjs','package.json','LICENSE']){
    const name=path.join('node_modules','docx',file);
    copy(path.join(__dirname,name),path.join(app,name));
  }
  const manifest=workManifest(meta);
  const optional=[];
  if(windowsUnified){
    manifest.lagCompanyMode='optin-review-v1';
    // Allowlist only the device side. No server code, files or saved state.
    optional.push('company-bridge.cjs','company/setup.cjs','company/connector.cjs','company/reporter.cjs','company/reader.cjs');
  }
  fs.writeFileSync(path.join(app,'package.json'),JSON.stringify(manifest,null,2));
  for(const name of ['entry.cjs','main.cjs','preload.cjs','facts.cjs','daily.cjs','archives.cjs','today.cjs','word.cjs','calendar.js','report.js','report.css','report.html',
    'lifecycle.cjs','follow-task.cjs','follow-exit.cjs','options.cjs','integration.cjs','records.cjs','mini-window.cjs','live-task.cjs','updates.cjs',
    'update-release.cjs','update-network.cjs','update-key.json','update-install.cjs',...optional]){
    copy(path.join(__dirname,name),path.join(app,'workday',name));
  }
  if(windowsUnified)fs.writeFileSync(path.join(app,'workday/unified-v1.txt'),'optin-review-v1\n',{flag:'wx'});
  for(const name of ['metrics.js','usage.js','usage.css','preferences.js','preferences.css','company-settings.js','mini.js'])
    copy(path.join(__dirname,name),path.join(app,'src/electron/renderer',name));
  for(const icon of ['icon.png','icon-win.png','icons/tray-token-monitor.png']){
    fs.copyFileSync(png,path.join(app,'assets',icon));
  }
  require('./widget.cjs').applyOverlay(app);
  require('./branding.cjs').applyBranding(app);
  fs.unlinkSync(path.join(app,'assets/icons/token-monitor.svg'));
  require('./focus.cjs').applyFocus(app);
}
if(require.main===module)prepare(process.argv[2],process.argv[3],process.argv[4]);
module.exports={prepare,stageOverlay,workManifest};
