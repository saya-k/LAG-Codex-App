'use strict';
// Build a universal Electron shell first. Stage both locked native packages
// outside ASAR so the collector always executes the binary for process.arch.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync,spawn}=require('node:child_process');
const assert=require('node:assert/strict');
const {setTimeout:sleep}=require('node:timers/promises');
const {ROOT,UPSTREAM_ROOT}=require('../../../upstream.js');
const {stageOverlay}=require('../stage.cjs');
const pkg=require('../package.json');
const upstream=require(path.join(UPSTREAM_ROOT,'package.json'));

function build(destination,icon) {
  if(process.platform!=='darwin'||!destination||!icon)throw Error('Usage on macOS: node pack/mac.cjs <new folder> <icon.png>');
  if(upstream.version!=='0.63.1')throw Error('Unexpected upstream version');
  const png=fs.realpathSync(icon);
  const img=fs.readFileSync(png);
  if(img.toString('hex',0,8)!=='89504e470d0a1a0a'||img[25]!==6||
    img.readUInt32BE(16)!==1024||img.readUInt32BE(20)!==1024)throw Error('Expected branded RGBA PNG');
  fs.mkdirSync(destination);
  const base=fs.realpathSync(destination);
  const run=(cwd,bin,args,env={})=>execFileSync(bin,args,{cwd,stdio:'inherit',env:{...process.env,...env}});
  const copy=(src,dest)=>fs.cpSync(src,dest,{recursive:true,errorOnExist:true,force:false});
  function install(key,args) {
    const dir=path.join(base,key);
    fs.mkdirSync(dir);
    for(const file of ['package.json','package-lock.json'])copy(path.join(UPSTREAM_ROOT,file),path.join(dir,file));
    run(dir,'npm',['ci','--ignore-scripts','--no-audit','--no-fund',...args]);
    return path.join(dir,'node_modules');
  }
  const tools=install('tools',['--include=dev']);
  const shell=path.join(base,'shell');
  fs.mkdirSync(shell);
  const {name,version,description,license}=pkg;
  const productName=pkg.productName;
  const copyright='Copyright © 2026 '+pkg.author+' (LAG Codex modifications)';
  const cfg={name,version,description,license,productName,author:pkg.author,main:'stub.cjs',
    build:{productName,copyright,buildVersion:'0.63.1.14',appId:'local.opentokenmonitor.workday',asar:true,npmRebuild:false,
      electronVersion:upstream.devDependencies.electron,files:['stub.cjs','package.json'],
      mac:{identity:null,notarize:false,icon:'icon.png',category:'public.app-category.developer-tools',
        extendInfo:{LSUIElement:true,NSHumanReadableCopyright:copyright}}}};
  fs.writeFileSync(path.join(shell,'package.json'),JSON.stringify(cfg));
  fs.writeFileSync(path.join(shell,'stub.cjs'),'throw Error("Unstaged shell");');
  copy(png,path.join(shell,'icon.png'));
  run(shell,path.join(tools,'.bin/electron-builder'),['--mac','dir','--universal','--publish','never'],
    {CSC_IDENTITY_AUTO_DISCOVERY:'false'});
  const bundle=path.join(shell,'dist/mac-universal',productName+'.app');
  const resources=path.join(bundle,'Contents/Resources');
  const exe=path.join(bundle,'Contents/MacOS',productName);
  run(base,'lipo',[exe,'-verify_arch','arm64','x86_64']);
  run(base,'lipo',[exe,'-archs']);
  fs.unlinkSync(path.join(resources,'app.asar'));
  // electron-builder may stamp ASAR integrity metadata for the temporary shell.
  const plist=path.join(bundle,'Contents/Info.plist');
  const info=JSON.parse(execFileSync('plutil',['-convert','json','-o','-',plist],{encoding:'utf8'}));
  for(const key of ['CFBundleName','CFBundleDisplayName','CFBundleExecutable'])assert.equal(info[key],productName);
  assert.equal(info.NSHumanReadableCopyright,copyright);
  assert.equal(info.CFBundleIdentifier,cfg.build.appId);
  assert.ok(fs.statSync(path.join(resources,info.CFBundleIconFile)).size>0);
  console.log('Finder:',info.CFBundleName,info.CFBundleVersion,info.CFBundleIconFile,copyright);
  if(info.ElectronAsarIntegrity)run(base,'plutil',['-remove','ElectronAsarIntegrity',plist]);
  const app=path.join(resources,'app');
  const modules=path.join(app,'node_modules');
  const common=['--omit=dev','--no-bin-links','--include=optional'];
  const arm=install('arm64',[...common,'--cpu=arm64']);
  const intel=install('x64',[...common,'--cpu=x64']);
  copy(arm,modules);
  for(const prefix of ['@koromix/koffi-darwin-','@tokscale/cli-darwin-']){
    const dst=path.join(modules,prefix+'x64');
    if(!fs.existsSync(dst))copy(path.join(intel,prefix+'x64'),dst);
    for(const arch of ['arm64','x64']){
      const dir=path.join(modules,prefix+arch);
      const binary=fs.readdirSync(dir,{recursive:true}).find(n=>n.endsWith('.node')||n==='bin/tokscale');
      if(!binary)throw Error('Missing native payload: '+dir);
      const full=path.join(dir,binary);
      fs.chmodSync(full,0o755);
      run(base,'lipo',[full,'-verify_arch',arch==='arm64'?'arm64':'x86_64']);
      run(base,'codesign',['--force','--sign','-','--timestamp=none',full]);
      const lib=path.join(dir,'bin/libFoundationModels.dylib');
      if(fs.existsSync(lib))run(base,'codesign',['--force','--sign','-','--timestamp=none',lib]);
    }
  }
  stageOverlay(app,upstream,png);
  for(const f of ['LICENSE','THIRD_PARTY_NOTICES.md'])copy(path.join(ROOT,f),path.join(resources,f));
  run(base,'codesign',['--force','--deep','--sign','-','--timestamp=none',bundle]);
  run(base,'codesign',['--verify','--deep','--strict','--verbose=2',bundle]);
  const volume=path.join(base,'volume');
  fs.mkdirSync(volume);
  run(base,'ditto',[bundle,path.join(volume,productName+'.app')]);
  fs.symlinkSync('/Applications',path.join(volume,'Applications'));
  const dmg=path.join(base,'LAG-Codex-macOS-universal.dmg');
  for(let i=0;;i++){
    try{
      run(base,'hdiutil',['create','-ov','-volname',productName,'-srcfolder',volume,'-fs','HFS+','-format','UDZO',dmg]);
      break;
    }catch(e){
      if(i>=2)throw e;
      run(base,'sleep',['5']);
    }
  }
  run(base,'hdiutil',['verify',dmg]);
  run(base,'shasum',['-a','256',dmg]);
  fs.writeFileSync(path.join(base,'verified.txt'),pkg.version);
  return {dmg,base};
}

// Check the real disk image on a disposable runner. First launch its unchanged
// app, then use a second copy for UI assertions and mock the OS login service.
async function smoke({dmg,base}) {
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.WORKDAY_RUNNER_ENVIRONMENT!=='github-hosted')
    throw Error('Only run UI smoke tests on a disposable hosted runner');
  const mount=path.join(base,'mount'),bundle=path.join(base,'installed','LAG Codex.app');
  fs.mkdirSync(path.dirname(bundle));
  execFileSync('hdiutil',['attach','-readonly','-nobrowse','-mountpoint',mount,dmg]);
  try{execFileSync('ditto',[path.join(mount,'LAG Codex.app'),bundle]);}
  finally{execFileSync('hdiutil',['detach',mount]);}
  execFileSync('lipo',[path.join(bundle,'Contents/MacOS/LAG Codex'),'-verify_arch','arm64','x86_64']);
  const appMeta=JSON.parse(fs.readFileSync(path.join(bundle,'Contents/Resources/app/package.json'),'utf8'));
  for(const key of ['version','author','productName'])assert.equal(appMeta[key],pkg[key]);
  execFileSync('codesign',['--verify','--deep','--strict','--verbose=2',bundle],{stdio:'inherit'});
  const profile=path.join(require('node:os').homedir(),'Library/Application Support/OpenTokenMonitorWork');
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile,'workday-options.json'),JSON.stringify({autoStart:false,followCodex:false}),{flag:'wx'});
  const launch=spawn(path.join(bundle,'Contents/MacOS/LAG Codex'),[],{stdio:'inherit',
    env:{...process.env,CODEX_HOME:path.join(base,'empty-codex'),PW_AI_HOME:path.join(base,'empty-legacy')}});
  const exited=new Promise((resolve,reject)=>{launch.once('exit',resolve);launch.once('error',reject);});
  try{
    await Promise.race([sleep(10000),exited]);
    assert.equal(launch.exitCode,null,'App exited during startup');
    assert.equal(launch.signalCode,null,'App terminated during startup');
    assert.ok(fs.statSync(path.join(profile,'workday.sqlite3')).size>0);
    console.log('Unmodified DMG app running after 10s; local database initialized on',process.arch);
  }finally{
    if(launch.exitCode===null&&launch.signalCode===null)launch.kill('SIGTERM');
    await Promise.race([exited,sleep(5000,{},{ref:false})]);
    if(launch.exitCode===null&&launch.signalCode===null)launch.kill('SIGKILL');
  }
  const dir=path.join(base,'workday-smoke');
  fs.mkdirSync(dir);
  const copy=path.join(dir,'LAG Codex.app');
  execFileSync('ditto',[bundle,copy]);
  const wd=path.join(copy,'Contents/Resources/app/workday');
  const boot=path.join(wd,'entry.cjs');
  fs.renameSync(boot,path.join(wd,'smoke-entry.cjs'));
  fs.copyFileSync(path.join(__dirname,'probe.cjs'),boot);
  execFileSync('codesign',['--force','--deep','--sign','-','--timestamp=none',copy]);
  try{
    execFileSync(path.join(copy,'Contents/MacOS/LAG Codex'),[],{timeout:65000,stdio:'inherit',
      env:{...process.env,WORKDAY_SMOKE_DIR:dir}});
  }finally{
    const output=path.join(dir,'result.json');
    if(fs.existsSync(output))console.log(fs.readFileSync(output,'utf8'));
  }
}

if(require.main===module&&process.argv[2]==='--verify-dmg'){
  if(process.platform!=='darwin')throw Error('macOS is required');
  const dmg=fs.realpathSync(process.argv[3]);
  execFileSync('hdiutil',['verify',dmg],{stdio:'inherit'});
  const base=fs.mkdtempSync(path.join(path.dirname(dmg),'release-check-'));
  smoke({base,dmg}).catch(e=>{console.error(e);process.exitCode=1;});
}else if(require.main===module){
  const result=build(process.argv[2],process.argv[3]);
  if(process.argv[4]==='--smoke')smoke(result).catch(e=>{console.error(e);process.exitCode=1;});
}
