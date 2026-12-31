'use strict';

// The main process verifies the release before asking this module to hand off.
// The isolated helper receives one job over its parent's IPC channel. No URL,
// command, executable path or installer arguments from a renderer are accepted.
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const {spawn,execFile}=require('node:child_process');
const run=require('node:util').promisify(execFile);
const {setTimeout:pause}=require('node:timers/promises');
const {parse,compare,authenticate,names}=require('./update-release.cjs');
const {spki}=require('./update-key.json');
const win=process.platform==='win32';
const runtime=['LAG Codex.exe','icudtl.dat','v8_context_snapshot.bin'];
const product='LAG Codex';
const bundle=product+'.app';
const payload=names[process.platform];
const jobName=/^worker-[A-Za-z0-9]{6}$/;
const key='HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OpenTokenMonitorWork';
const entry=win?'LAG Codex.exe':'Contents/MacOS/LAG Codex';
const resources=win?'resources/app':'Contents/Resources/app';
const reject=(code,stage)=>{throw Object.assign(Error(code),{code,stage})};
const requirePath=(value,stage)=>{if(!value)reject('UPDATE_PATH',stage)};
const requireValid=value=>{if(!value)reject('UPDATE_INVALID')};
const same=(a,b)=>win?a.toLowerCase()===b.toLowerCase():a===b;
const attempt=fn=>{try{return fn()}catch{return undefined}};

// Send only bounded diagnostic codes, never command output, paths or IPC data.
function failure(error,step='HELPER'){
  const code=['UPDATE_INVALID','UPDATE_PATH','EACCES','EPERM','EBUSY','ENOSPC','EROFS','ENOENT']
    .includes(error?.code)?error.code:'UPDATE_HELPER';
  const stage=typeof error?.stage==='string'&&/^[A-Z_]{2,24}$/.test(error.stage)?error.stage:step;
  return {code,stage};
}
function local(name,directory=false){
  requirePath(typeof name==='string'&&path.isAbsolute(name)&&!/^[/\\]{2}/.test(name),'ABSOLUTE');
  requirePath(same(fs.realpathSync.native(name),name),'REALPATH');
  const info=fs.lstatSync(name);
  requirePath(directory?info.isDirectory():info.isFile(),'FILE_TYPE');
  return info;
}
function manifest(dir){
  local(dir,true);
  local(path.join(dir,entry));
  const app=path.join(dir,resources);
  local(path.join(app,'workday/entry.cjs'));
  const file=path.join(app,'package.json');
  requirePath(local(file).size<1024*1024,'APP_MANIFEST');
  const p=JSON.parse(fs.readFileSync(file,'utf8'));
  requirePath(p.productName===product&&p.author==='saya-k'&&p.name==='open-token-monitor-work'&&
    p.main==='workday/entry.cjs'&&parse(p.version),'APP_MANIFEST');
  return p.version;
}
function location({execPath,platform,packaged}){
  requirePath(packaged===true&&platform===process.platform&&(win||platform==='darwin'),'PLATFORM');
  requirePath(win?process.arch==='x64':process.getuid()!==0,'RUNTIME');
  const roots=win?[path.join(process.env.LOCALAPPDATA,'Programs/OpenTokenMonitorWork')]:
    [path.join('/Applications',bundle),path.join(os.homedir(),'Applications',bundle)];
  const dir=roots.find(base=>same(path.join(base,entry),execPath));
  requirePath(dir&&same(__dirname,path.join(dir,resources,'workday')),'APP_ROOT');
  fs.accessSync(path.dirname(dir),fs.constants.W_OK);
  if(win)local(path.join(dir,'Uninstall.exe'));
  return {dir,current:manifest(dir)};
}
function canInstall(opts){
  return !!attempt(()=>same(opts.execPath,process.execPath)&&location(opts));
}
function profileRoot(profile,firstRun=false){
  const expected=win?(fs.existsSync('D:\\CodexData')?'D:\\CodexData':process.env.APPDATA):
    path.join(os.homedir(),'Library/Application Support');
  requirePath(same(profile,path.join(expected,'OpenTokenMonitorWork')),'PROFILE');
  const root=path.join(profile,'updates');
  if(firstRun)local(profile,true);
  if(!firstRun||fs.existsSync(root))local(root,true);
  return root;
}
function validate(info){
  const {dir,current}=location(info);
  const {version,profile,file,sha256,size,doc}=info;
  // Do not trust IPC values alone, even from an apparent updater process.
  requireValid(parse(version)&&compare(version,current)>0&&
    attempt(()=>authenticate(doc,spki,process.platform,{version,bin:{sha256,size}})));
  const root=profileRoot(profile),folder=path.dirname(file);
  requirePath(/^pkg-[A-Za-z0-9]{6}$/.test(path.basename(folder))&&
    same(path.dirname(folder),root)&&same(file,path.join(folder,payload)),'PACKAGE_PATH');
  const item=local(file);
  requireValid(item.size===size&&item.nlink===1);
  return {dir,current,root};
}
// Check the fixed NSIS product resources for packaging mistakes. These fields
// are not a signature: the trust decision is made by the release verifier.
function nsisHeader(header,version){
  for(const [key,value] of [['CompanyName','saya-k'],['ProductName',product],['ProductVersion',version]]){
    const index=header.indexOf(key+'\0');
    requireValid(index!==-1&&header.slice(index+key.length+1).replace(/^\0/,'').startsWith(value+'\0'));
  }
}
async function verify({file,sha256,version,size}){
  const hash=crypto.createHash('sha256');
  const head=win?Buffer.alloc(Math.min(size,1024*1024)):null;
  let read=0;
  for await(const chunk of fs.createReadStream(file)){
    if(head&&read<head.length)chunk.copy(head,read);
    read+=chunk.length;
    requireValid(read<=size);
    hash.update(chunk);
  }
  requireValid(read===size&&hash.digest('hex')===sha256);
  if(head)nsisHeader(head.toString('utf16le'),version);
}
function environment(){
  const env={...process.env};
  for(const k of Object.keys(env))if(/^(?:ELECTRON_RUN_AS_NODE|NODE_OPTIONS|NODE_PATH|NODE_CHANNEL_FD|NODE_CHANNEL_SERIALIZATION_MODE|DYLD_.+|WORKDAY_SMOKE_DIR)$/i.test(k))delete env[k];
  return env;
}
function alive(pid){
  // Signal 0 only probes existence. Never terminate other running applications.
  try{process.kill(pid,0);return true}catch(e){return e.code!=='ESRCH'}
}
async function until(check,ms){
  const end=Date.now()+ms;
  do{
    if(check())return true;
    await pause(250);
  }while(Date.now()<end);
  return false;
}
function removeJob(root,job){
  if(!jobName.test(path.basename(job))||!same(path.dirname(job),root))return;
  local(job,true);
  for(const f of [...runtime,'pending.json','started','debug.log'])attempt(()=>fs.unlinkSync(path.join(job,f)));
  attempt(()=>fs.rmdirSync(job));
}
function removeTransfer(file){
  attempt(()=>fs.unlinkSync(file));
  attempt(()=>fs.rmdirSync(path.dirname(file)));
}

// Launch detection is independent of the window's visibility. Closing to the
// tray or following Codex must not cause a successful upgrade to roll back.
function acknowledge({profile,version}){
  attempt(()=>{
    const root=profileRoot(profile);
    for(const item of fs.readdirSync(root).filter(s=>jobName.test(s))){
      const job=path.join(root,item);
      attempt(()=>{
        local(job,true);
        const state=path.join(job,'pending.json');
        requirePath(local(state).size<1024,'START_MARKER');
        const data=JSON.parse(fs.readFileSync(state,'utf8'));
        if(!Number.isSafeInteger(data.pid)||data.pid<1)return;
        if(!alive(data.pid)){removeJob(root,job);return;}
        if(data.version!==version)return;
        fs.writeFileSync(path.join(job,'started'),version,{flag:'wx',mode:0o600});
        // On Windows the helper cannot remove its own mapped executable.
        if(win){
          let tries=0;
          const timer=setInterval(()=>{
            if(!alive(data.pid)){
              clearInterval(timer);
              attempt(()=>removeJob(root,job));
            }else if(++tries>=60)clearInterval(timer);
          },1000);
          timer.unref();
        }
      });
    }
  });
}
function receipt(root,result){
  const dest=path.join(root,'last-install.json');
  const temp=dest+'.'+crypto.randomUUID();
  fs.writeFileSync(temp,JSON.stringify(result),{flag:'wx',mode:0o600});
  fs.renameSync(temp,dest);
}
function takeResult({profile,version}){
  return attempt(()=>{
    const file=path.join(profileRoot(profile),'last-install.json');
    if(local(file).size>=1024)return;
    const data=JSON.parse(fs.readFileSync(file,'utf8'));
    if(data.active!==version||typeof data.ok!=='boolean'||!parse(data.version))return;
    fs.unlinkSync(file);
    return {ok:data.ok,version:data.version,...(!data.ok&&data.failure?{failure:failure(data.failure)}:{})};
  })??null;
}

// The helper never requests elevation or changes a security policy. Use only
// local system tools with discrete arguments. All paths come from the fixed
// installation and the private download directory.
async function command(exe,args){
  return (await run(exe,args,{env:environment(),windowsHide:true,encoding:'utf8'})).stdout;
}
function registryText(bytes){
  // The value names and version are ASCII. Let reg.exe itself compare the
  // Unicode path; never reconstruct it from a console code page.
  return bytes.toString(bytes[1]===0||bytes[0]===255&&bytes[1]===254?'utf16le':'utf8');
}
async function reg(args){
  const result=await run(path.join(process.env.SystemRoot,'System32/reg.exe'),[...args,'/reg:64'],
    {env:environment(),windowsHide:true,encoding:'buffer',timeout:5000});
  return registryText(result.stdout);
}
async function checkWindows(dir,version,query=reg,wait=pause){
  // An installer can be between registry writes. Retry the entire read-only
  // snapshot, not the installer. No mismatch is accepted on the second pass.
  for(let pass=0;;pass++){
    let stage='REG_PATH',installed;
    try{
      const out=await query(['query',key,'/f',dir,'/d','/e']);
      requirePath(/^[ \t]*InstallLocation[ \t]+REG_SZ\b/im.test(out),stage);
      stage='REG_READ';
      const data=await query(['query',key]);
      installed=data.match(/^[ \t]*DisplayVersion[ \t]+REG_SZ[ \t]+(\S+)[ \t]*$/im)?.[1];
      requirePath(installed===version,'REG_VERSION');
      // Only used for restoring the Apps & Features size after rollback.
      // Absent metadata cannot turn a verified installation into a bad path.
      const row=data.split(/\r?\n/).find(line=>/^[ \t]*EstimatedSize[ \t]+REG_\w+\b/i.test(line));
      if(!row)return null;
      const old=row.match(/^[ \t]*EstimatedSize[ \t]+REG_DWORD[ \t]+(0x[0-9a-f]{1,8}|\d{1,10})[ \t]*$/i)?.[1];
      requirePath(old&&Number(old)<=0xffffffff,'REG_SIZE');
      return old;
    }catch(e){
      if(pass){
        const error=Object.assign(Error('Registration check failed'),failure(e,stage));
        // Only the preflight uses this observation. failure() strips it from IPC.
        if(error.stage==='REG_VERSION'&&parse(installed))error.observed=installed;
        throw error;
      }
      await wait(800);
    }
  }
}
// A packaged launcher and Explorer may see different HKCU views. Only at
// user-initiated preflight, reconcile a known stale *display version* in the
// current view. No startup task, elevation, registry creation or command edits.
// reg.exe is still the read-only authority in both preflight and the helper.
const inspectRegistration=String.raw`
$ErrorActionPreference='Stop'
$base=[Microsoft.Win32.RegistryKey]::OpenBaseKey('CurrentUser','Registry64')
$commit=$env:LAG_REPAIR_EXPECTED.Length -gt 0
$sub=$base.OpenSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenTokenMonitorWork',$commit)
if(!$sub){throw 'Missing registration'}
$dir=[IO.Path]::Combine([Environment]::GetFolderPath('LocalApplicationData'),'Programs\OpenTokenMonitorWork')
function Image($name){
  $f=[Diagnostics.FileVersionInfo]::GetVersionInfo([IO.Path]::Combine($dir,$name))
  return [ordered]@{publisher=$f.CompanyName;name=$f.ProductName;original=$f.OriginalFilename;product=$f.ProductVersion;file=$f.FileVersion}
}
function Snapshot {
  $data=[ordered]@{root=$dir;exe=(Image 'LAG Codex.exe');uninstall=(Image 'Uninstall.exe')}
  foreach($name in 'DisplayName','Publisher','InstallLocation','DisplayVersion','UninstallString','QuietUninstallString','DisplayIcon'){
    if($sub.GetValueKind($name) -ne 'String'){throw 'Unexpected value type'}
    $data[$name]=$sub.GetValue($name,$null,'DoNotExpandEnvironmentNames')
  }
  return [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($data|ConvertTo-Json -Compress -Depth 3)))
}
try{
  $snapshot=Snapshot
  if($commit){
    if($snapshot -cne $env:LAG_REPAIR_EXPECTED){throw 'Registration or files changed'}
    $sub.SetValue('DisplayVersion',$env:LAG_REPAIR_CURRENT,'String')
    $sub.Flush()
    $snapshot=Snapshot
  }
  [Console]::Write($snapshot)
}finally{$sub.Dispose();$base.Dispose()}
`;
async function registration(previous,version){
  // Fixed script, fixed names. The opaque fingerprint is passed as data, not
  // command text. Read the native Unicode values instead of console output.
  const exe=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const {stdout}=await run(exe,['-NoLogo','-NoProfile','-NonInteractive','-Command',inspectRegistration],{
    env:{...environment(),LAG_REPAIR_EXPECTED:previous?.snapshot||'',LAG_REPAIR_CURRENT:version||''},
    windowsHide:true,encoding:'utf8',timeout:10000,maxBuffer:32768
  });
  const snapshot=stdout.trim();
  return {snapshot,data:JSON.parse(Buffer.from(snapshot,'base64').toString('utf8'))};
}
function verifyOwner(dir,current,data){
  const old=data.DisplayVersion;
  const prior=/^0\.63\.1-work\.(1|[3-9]|1[0-6])$/.exec(old);
  requirePath(prior&&parse(old)&&/^0\.63\.1-work\.(?:[89]|1[0-7])$/.test(current)&&
    parse(current)&&compare(old,current)<0,'REG_VERSION');
  const build=Number(prior[1]);
  const brand=build<8?'Open Token Monitor 工作版':product;
  const publishers=build<8?['Open Token Monitor · 本地定制版']:['saya-k'];
  if(build===7)publishers.push('saya-k'); // both shipped .7 variants
  const uninstall='"'+path.win32.join(dir,'Uninstall.exe')+'"';
  const icon=build===1?'Token Monitor Work.exe':'resources/app/assets/icon.ico';
  const expectedIcon='"'+path.win32.join(dir,icon)+'",0';
  const exact=(actual,expected)=>typeof actual==='string'&&actual.toLowerCase()===expected.toLowerCase();
  requirePath(exact(data.root,dir)&&exact(data.InstallLocation,dir)&&data.DisplayName===brand&&
    publishers.includes(data.Publisher)&&exact(data.UninstallString,uninstall)&&
    exact(data.QuietUninstallString,uninstall+' /S')&&exact(data.DisplayIcon,expectedIcon),'REG_IDENTITY');
  const peVersion=current.replace('-work.','.');
  const own=pe=>pe?.publisher==='saya-k'&&pe.name===product&&pe.file===peVersion;
  requirePath(own(data.exe)&&data.exe.original==='LAG Codex.exe'&&data.exe.product===peVersion&&
    own(data.uninstall)&&data.uninstall.product===current,'REG_IDENTITY');
}
async function checkedRegistration(dir,current,checkLocal,inspect=registration,check=checkWindows){
  let observed;
  try{return await check(dir,current);}
  catch(e){
    if(e.code!=='UPDATE_PATH'||e.stage!=='REG_VERSION'||!parse(e.observed)||compare(e.observed,current)>=0)throw e;
    observed=e.observed;
  }
  checkLocal();
  const prior=await inspect().catch(()=>reject('UPDATE_PATH','REG_IDENTITY'));
  requirePath(prior.data?.DisplayVersion===observed,'REG_VERSION');
  verifyOwner(dir,current,prior.data);
  checkLocal();
  try{
    // The writer re-reads the complete snapshot on its already-open key.
    // Do not "restore" a stale version or race a second installer on error.
    const next=await inspect(prior,current);
    requirePath(next.data.DisplayVersion===current,'REG_REPAIR');
    await check(dir,current);
  }catch{reject('UPDATE_PATH','REG_REPAIR');}
}
async function preflight(opts){
  requirePath(same(opts.execPath,process.execPath),'CALLER');
  const {dir,current}=location(opts);
  requirePath(current===opts.version,'APP_VERSION');
  profileRoot(opts.profile,true);
  // access(W_OK) alone cannot prove that a sibling swap can be created.
  const probe=fs.mkdtempSync(path.join(path.dirname(dir),'.lag-change-'));
  fs.rmdirSync(probe);
  if(win)await checkedRegistration(dir,current,()=>{
    const actual=location(opts);
    requirePath(same(actual.dir,dir)&&actual.current===current,'APP_VERSION');
    for(const name of [entry,'Uninstall.exe'])requirePath(local(path.join(dir,name)).nlink===1,'REG_IDENTITY');
  });
}
async function restoreWindows(dir,version,size){
  await reg(['add',key,'/v','DisplayVersion','/t','REG_SZ','/d',version,'/f']);
  if(size!==null)await reg(['add',key,'/v','EstimatedSize','/t','REG_DWORD','/d',size,'/f']);
  else if(await checkWindows(dir,version)!==null)await reg(['delete',key,'/v','EstimatedSize','/f']);
  const restored=await checkWindows(dir,version);
  requirePath(size===null?restored===null:restored!==null&&Number(restored)===Number(size),'REG_RESTORE');
}
async function prepareMac({file,version},job,newDir){
  const mount=path.join(job,'volume');
  const image=path.join(mount,bundle);
  await command('/usr/bin/hdiutil',['verify',file]);
  fs.mkdirSync(mount);
  await command('/usr/bin/hdiutil',['attach','-readonly','-nobrowse','-noautoopen','-mountpoint',mount,file]);
  try{
    requireValid(manifest(image)===version);
    await command('/usr/bin/ditto',[image,newDir]);
  }finally{
    await command('/usr/bin/hdiutil',['detach',mount]);
    attempt(()=>fs.rmdirSync(mount));
  }
  await command('/usr/bin/codesign',['--verify','--deep','--strict',newDir]);
  const id=await command('/usr/bin/plutil',['-extract','CFBundleIdentifier','raw',path.join(newDir,'Contents/Info.plist')]);
  requireValid(id.trim()==='local.opentokenmonitor.workday'&&manifest(newDir)===version);
  await command('/usr/bin/lipo',[path.join(newDir,entry),'-verify_arch','arm64','x86_64']);
}
async function launch(dir,job,version){
  const pending=path.join(job,'pending.json'),started=path.join(job,'started');
  attempt(()=>fs.unlinkSync(pending));
  attempt(()=>fs.unlinkSync(started));
  fs.writeFileSync(pending,JSON.stringify({pid:process.pid,version}),{flag:'wx',mode:0o600});
  const app=spawn(win?path.join(dir,entry):'/usr/bin/open',win?[]:['-n','-W',dir],{
    env:environment(),cwd:os.homedir(),detached:true,stdio:'ignore'
  });
  let stopped=false;
  app.once('error',()=>{stopped=true});
  app.once('exit',()=>{stopped=true});
  app.unref();
  const ready=()=>attempt(()=>fs.readFileSync(started,'utf8'))===version;
  await until(()=>stopped||ready(),60000);
  if(ready())return 'started';
  // Never overwrite an app that's still running, e.g. behind a system prompt.
  return stopped?'failed':'waiting';
}
function cleanSwap(dir,swap){
  const parent=path.dirname(dir);
  requirePath(path.dirname(swap)===parent&&/^\.lag-change-[A-Za-z0-9]{6}$/.test(path.basename(swap)),'SWAP');
  local(swap,true);
  fs.rmSync(swap,{recursive:true,maxRetries:3});
}
async function move(from,to){
  // The exiting GPU/renderer children or antivirus may briefly hold a file.
  for(let i=0;;i++){
    try{return fs.renameSync(from,to)}
    catch(e){
      if(i===20||!['EACCES','EPERM','EBUSY'].includes(e.code))throw e;
      await pause(250);
    }
  }
}

// Both platforms keep the original tree intact on the installation volume.
// Only this helper's fresh swap directory is eligible for recursive removal.
async function replace({dir,swap,current,version,install,restore,start,record}){
  const old=path.join(swap,'previous'),partial=path.join(swap,'incomplete');
  let moved=false,safeToClean=false,step='MOVE';
  try{
    await move(dir,old);
    moved=true;
    step='INSTALL';
    await install();
    step='INSTALLED_APP';
    requireValid(manifest(dir)===version);
    step='RECEIPT';
    record({ok:true,active:version,version});
    step='RESTART';
    const status=await start(version);
    if(status==='failed')throw Error('New app exited before startup');
    safeToClean=status==='started';
    return status;
  }catch(e){
    let problem=failure(e,step);
    if(moved){
      // Leave the backup for manual recovery if any rename is refused.
      if(fs.existsSync(dir)){
        local(dir,true);
        await move(dir,partial);
      }
      await move(old,dir);
      safeToClean=true;
      try{await restore();}
      catch(regError){problem={...failure(regError),stage:'REG_RESTORE'};}
    }
    attempt(()=>record({ok:false,active:current,version,failure:problem}));
    if(manifest(dir)===current)await start(current);
    return 'restored';
  }finally{
    if(!moved||safeToClean)attempt(()=>cleanSwap(dir,swap));
  }
}
async function prepare(info,job){
  const {dir,root,current}=validate(info);
  const {file,pid,version}=info;
  requirePath(process.ppid===pid,'PARENT_PID');
  requirePath(jobName.test(path.basename(job))&&same(path.dirname(job),root),'WORKER_DIR');
  local(job,true);
  requirePath(same(process.execPath,win?path.join(job,entry):info.execPath),'WORKER_EXE');
  await verify(info);
  const size=win?await checkWindows(dir,current):null;
  const swap=fs.mkdtempSync(path.join(path.dirname(dir),'.lag-change-'));
  const staged=path.join(swap,bundle);
  let executing=false;
  try{
    if(!win)await prepareMac(info,job,staged);
    const commit=await new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(false),30000);
      process.once('disconnect',()=>{clearTimeout(timer);resolve(false)});
      process.once('message',message=>{clearTimeout(timer);resolve(message==='commit')});
      process.send('ready');
    });
    if(!commit||!await until(()=>!alive(pid),60000)){
      return;
    }
    try{
      requirePath(manifest(dir)===current,'APP_VERSION');
      if(win){
        // Verify the installed channel before moving anything out of the way.
        const work=path.join(dir,resources,'workday');
        const marker=path.join(work,'unified-v1.txt');
        requirePath(local(marker).size<64&&fs.readFileSync(marker,'utf8').trim()==='optin-review-v1','CHANNEL');
        local(path.join(work,'company/connector.cjs'));
        await checkWindows(dir,current);
        await verify(info);
      }
    }catch(e){
      attempt(()=>receipt(root,{ok:false,active:current,version,failure:failure(e,'RECHECK')}));
      if(manifest(dir)===current)await launch(dir,job,current);
      return;
    }
    executing=true;
    await replace({dir,swap,current,version,
      install:async()=>{
        if(win){
          // The user-selected upgrade must also display the installation notice.
          await run(file,[],{env:environment(),windowsHide:false,encoding:'utf8'});
          await checkWindows(dir,version);
        }else fs.renameSync(staged,dir);
      },
      restore:async()=>{if(win)await restoreWindows(dir,current,size)},
      start:v=>launch(dir,job,v),
      record:result=>receipt(root,result)
    });
  }finally{
    if(!executing)attempt(()=>cleanSwap(dir,swap));
    removeTransfer(file);
    if(!win)attempt(()=>removeJob(root,job));
  }
}

// A successful spawn alone isn't enough. Keep the current app open until
// the helper has loaded and verified its inputs and acknowledged readiness.
async function handoff({file,sha256,size,version,execPath,platform,packaged,pid,profile,doc}){
  const info={file,sha256,size,version,execPath,platform,packaged,pid,profile,doc};
  let child,job,root;
  try{
    requirePath(pid===process.pid&&same(execPath,process.execPath),'CALLER');
    ({root}=validate(info));
    job=fs.mkdtempSync(path.join(root,'worker-'));
    if(win){
      // An in-use image blocks replacement on Windows. Run the bundled
      // runtime from a private sibling instead (no global Node dependency).
      for(const name of runtime){
        const src=path.join(path.dirname(execPath),name);
        local(src);
        await fs.promises.copyFile(src,path.join(job,name),fs.constants.COPYFILE_EXCL);
      }
    }
    child=spawn(win?path.join(job,entry):execPath,[__filename,'--lag-install'],{
      env:{...environment(),ELECTRON_RUN_AS_NODE:'1'},detached:true,windowsHide:true,
      cwd:job,stdio:['ignore','ignore','ignore','ipc']
    });
    await new Promise((resolve,fail)=>{
      const error=()=>{clearTimeout(timer);fail(Error('Helper did not confirm'))};
      const timer=setTimeout(error,300000);
      const cleanup=()=>clearTimeout(timer);
      child.once('error',error);
      child.once('exit',error);
      child.once('disconnect',error);
      child.once('message',message=>{
        cleanup();
        if(message==='ready')child.send('commit',e=>e?error():resolve());
        else if(message?.failure)fail(Object.assign(Error('Installer check failed'),failure(message.failure)));
        else error();
      });
      child.send({info,job},e=>{if(e)error()});
    });
  }catch(e){
    if(job){
      const remove=()=>attempt(()=>removeJob(root,job));
      if(child?.connected)attempt(()=>child.disconnect());
      if(child?.pid&&!await until(()=>!alive(child.pid),3000))child.once('exit',remove);
      else remove();
    }
    throw Object.assign(Error('Installer handoff failed'),failure(e));
  }finally{
    if(child?.connected)attempt(()=>child.disconnect());
    child?.unref();
  }
}
if(require.main===module&&process.argv[2]==='--lag-install'&&process.send){
  process.once('message',async({info,job})=>{
    try{await prepare(info,job)}
    catch(e){
      process.exitCode=1;
      if(process.connected)process.send({failure:failure(e)});
    }
  });
}
module.exports={canInstall,preflight,handoff,acknowledge,takeResult};
if(process.env.NODE_TEST_CONTEXT)module.exports.testing={nsisHeader,replace,cleanSwap,local,manifest,verify,registryText,checkWindows,checkedRegistration,failure};
