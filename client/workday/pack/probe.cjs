'use strict';
// Test launcher for a separate copy only. Never include this in the payload.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {app}=require('electron');
const base=fs.realpathSync(process.env.WORKDAY_SMOKE_DIR);
assert.equal(path.basename(base),'workday-smoke');
assert.ok(fs.realpathSync(process.execPath).startsWith(base+path.sep));
assert.ok(app.isPackaged);
const result=path.join(base,'result.json');
const root=path.join(base,'本机 test');
fs.mkdirSync(root);
app.setPath('userData',root);
app.setPath('sessionData',root);
app.setPath('appData',root);
process.env.CODEX_HOME=path.join(root,'codex');
process.env.PW_AI_HOME=path.join(root,'legacy');
fs.mkdirSync(process.env.CODEX_HOME);
const login=[];
app.setLoginItemSettings=options=>login.push(options.openAtLogin);
app.getLoginItemSettings=()=>({openAtLogin:login.at(-1)===true});
function finish(code,data){
  fs.writeFileSync(result,JSON.stringify(data,null,2));
  app.exit(code);
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Exercise the packaged transport in the real Electron process. The default
// session already blocks outbound requests from the widget. Verify the live
// fixed shortcut itself, without the API fallback or any installer transfer.
async function verifyNetwork(){
  const {systemFetch}=require('./update-network.cjs');
  const {latestSigned,names,compare}=require('./update-release.cjs');
  const fetchRelease=systemFetch(require('electron').net);
  const offer=await latestSigned(fetchRelease,AbortSignal.timeout(45000),require('./update-key.json').spki,process.platform);
  assert.ok(offer,'Latest signed manifest unavailable');
  assert.ok(compare(offer.version,'0.63.1-work.12')>=0);
  assert.equal(offer.bin.name,names[process.platform]);
  return {signedRelease:offer.version,asset:offer.bin.name,source:'latest/download'};
}
async function verifyMini(c,run){
  const win=require('electron').BrowserWindow.fromWebContents(c);
  const original=win.getBounds();
  const home=process.env.CODEX_HOME;
  const now=Date.now(),dir=path.join(home,'sessions'),file=path.join(dir,'rollout-demo.jsonl');
  fs.mkdirSync(dir);
  const db=new (require('node:sqlite').DatabaseSync)(path.join(home,'state_5.sqlite'));
  db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,name TEXT,rollout_path TEXT)');
  db.prepare('INSERT INTO threads VALUES(?,?,?)').run('demo','样稿校对',file);
  db.close();
  const line=(type,payload,ago=0)=>JSON.stringify({type,timestamp:new Date(now-ago).toISOString(),payload})+'\n';
  fs.writeFileSync(file,line('session_meta',{id:'demo'},70000)+
    line('event_msg',{type:'task_started',turn_id:'demo-1'},65000)+
    line('event_msg',{type:'token_count',rate_limits:{limit_id:'codex',secondary:{
      used_percent:23,window_minutes:10080,resets_at:Math.floor(now/1000)+86400}}}));
  // The hosted smoke machine may have no running Codex desktop.
  await run('window.workday.updatePreferences({followCodex:false})');
  await sleep(1400);
  await run('window.workday.today()');
  const toggle=async selector=>{
    const region=await run('(()=>{const el=document.querySelector("'+selector+'");'+
      'el.dispatchEvent(new MouseEvent("dblclick",{bubbles:true,button:0}));return getComputedStyle(el).webkitAppRegion})()');
    assert.equal(region,'no-drag');
    await sleep(480);
  };
  await toggle('.titlebar .app-title');
  const mini=win.getBounds();
  assert.ok(mini.height<original.height&&mini.height<=60,JSON.stringify({mini,original}));
  const inspect=()=>run('["wdMiniQuota","wdMiniTitle","wdMiniTime"].map(id=>document.getElementById(id).textContent)');
  for(let i=0;i<16&&(await inspect())[1]!=='样稿校对';i++)await sleep(200);
  const labels=await inspect();
  assert.equal(labels[0],'周余 77%');
  assert.equal(labels[1],'样稿校对');
  assert.match(labels[2],/^01:\d\d$/);
  assert.ok(await run('!document.querySelector(".shell").offsetWidth && document.querySelector("#wdMini").offsetWidth>0'));
  fs.appendFileSync(file,line('event_msg',{type:'task_complete',turn_id:'demo-1',duration_ms:65000}));
  await sleep(2700);
  assert.equal((await inspect())[2],'01:05');
  await toggle('#wdMini .app-title');
  assert.deepEqual(win.getBounds(),original);
  assert.ok(await run('document.querySelector("#wdGeneral").offsetWidth>0&&!document.querySelector("#wdMini").offsetWidth'));
  await run('document.querySelector("#workdaySections [data-settings-section=updates]").click()');
  await sleep(500);
  const sections=await run('Array.from(document.querySelectorAll("#workdaySections [data-settings-section]"),e=>e.dataset.settingsSection)');
  assert.deepEqual(sections,['general','main','window','appearance','workday','updates']);
  assert.ok(await run('document.querySelector("#wdCheckUpdates").offsetWidth>0'));
  await run('document.querySelector("#wdCheckUpdates").click()');
  await sleep(200);
  assert.equal(await run('document.querySelector("#wdUpdateNote").textContent'),'当前环境不检查更新。');
  return {original,mini,labels,restored:true,sections,manualCheck:true};
}
const fail=e=>finish(1,{error:String(e.stack||e)});
setTimeout(()=>fail(new Error('Timed out loading packaged renderer')),45000);
app.on('web-contents-created',(_,c)=>{
  c.once('did-finish-load',async()=>{
    if(!c.getURL().endsWith('/index.html')&&!c.getURL().includes('/index.html?'))return;
    try{
      const run=js=>c.executeJavaScript(js);
      await sleep(2100);
      const value=await run('window.workday.preferences()');
      const title=await run('document.title');
      assert.equal(app.getName(),'LAG Codex');
      assert.equal(title,'LAG Codex');
      assert.equal(await run('document.querySelector(".app-title img").naturalWidth'),1024);
      assert.deepEqual(login,[true]);
      assert.equal(value.status.integration,'off');
      assert.equal(value.status.legacy,false);
      for(const key of ['autoStart','followCodex','closeToTray','recording'])assert.equal(value[key],true,key);
      for(let i=0;i<18&&!await run('!!document.querySelector("#wdWelcome")?.offsetWidth');i++)await sleep(400);
      const home=await run('({shell:document.querySelector(".shell")?.className,hidden:document.querySelector("#wdWelcome")?.hidden,width:document.querySelector("#wdWelcome")?.offsetWidth})');
      assert.ok(home.width,JSON.stringify({home,status:value.status}));
      await run('document.querySelector("#settingsButton").click()');
      await sleep(500);
      await run('document.querySelector("#workdaySections [data-settings-section=general]").click()');
      await sleep(500);
      const toggles=await run('["wdAutoStart","wdFollowCodex","wdCloseToTray"].map(id=>document.getElementById(id).checked)');
      assert.deepEqual(toggles,[true,true,true]);
      const probe=require('./lifecycle.cjs');
      const detected=(process.platform==='darwin'?probe.macDesktopProbe:probe.desktopProbe)(require('koffi'))();
      assert.equal(typeof detected,'boolean');
      assert.deepEqual(fs.readdirSync(process.env.CODEX_HOME),[]);
      assert.equal(await run('document.getElementById("wdAutoUpdate").checked'),true);
      const liveNetwork=process.env.WORKDAY_VERIFY_NETWORK==='1'||
        (process.env.GITHUB_ACTIONS==='true'&&process.env.WORKDAY_RUNNER_ENVIRONMENT==='github-hosted');
      const [mini,network]=await Promise.all([verifyMini(c,run),liveNetwork?verifyNetwork():undefined]);
      assert.equal(await run('window.workday.open()'),true);
      await sleep(1100);
      const report=require('electron').BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('/report.html'));
      assert.ok(report);
      const reportTitle=await report.webContents.executeJavaScript('document.title');
      assert.equal(reportTitle,'工作日报 · LAG Codex');
      assert.equal(await report.webContents.executeJavaScript('document.querySelector(".brand img").naturalWidth'),1024);
      const credit=await run('document.querySelector("#wdVersion").textContent');
      assert.equal(credit,value.version+' · saya-k');
      finish(0,{version:value.version,os:process.platform,arch:process.arch,title,credit,toggles,login,detected,reportTitle,legacy:false,mini,network});
    }catch(e){fail(e);}
  });
});
try{require('./smoke-entry.cjs');}catch(e){fail(e);}
