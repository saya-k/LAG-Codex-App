'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createLifecycle, isDesktop, patchLifecycle, macDesktopProbe} = require('../lifecycle.cjs');

function fixture(prefs={},desktop=false,{platform='win32',initialize=()=>false,configure}={}) {
  const state = {...{autoStart:false,followCodex:false,closeToTray:true},...prefs};
  const events = [], writes = [];
  const app = new EventEmitter();
  let timer, login=false, probeCount=0, visible=false;
  const win = {
    isDestroyed:()=>false,isVisible:()=>visible,
    hide() { visible=false;events.push('hide'); },
    showInactive() { visible=true;events.push('show'); }
  };
  app.getLoginItemSettings = () => ({openAtLogin:login});
  app.setLoginItemSettings = op => { writes.push(op);login=op.openAtLogin; };
  app.isPackaged=true;
  configure?.(app);
  const life = createLifecycle({
    app, widget:()=>win, getPreferences:()=>state, onChange:active=>events.push(active),
    platform,initialize,probe:()=>{probeCount++;return desktop;},
    schedule:fn=>{timer=fn;return 1;},cancel:()=>{timer=null;}
  });
  life.start();
  return {life,app,events,writes,
    tick(value) { desktop=value;timer?.(); },
    save(patch) {
      const next = {...state,...patch};
      life.apply(next,state);
      Object.assign(state,next);
    },
    counts:()=>[probeCount,!!timer],
    visible:()=>visible
  };
}

test('only the Codex desktop shell matches, never the CLI or standalone ChatGPT', () => {
  const base='C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1225_x64__2p2nqsd0c76g0\\app\\';
  assert.equal(isDesktop(base+'ChatGPT.exe'),true);
  assert.equal(isDesktop(base+'Codex.exe'),true);
  for (const path of [base+'resources\\codex.exe',base+'extension-host.exe',
    base.replace('OpenAI.Codex_', 'OpenAI.ChatGPT_')+'ChatGPT.exe',
    'D:\\bin\\codex.exe','C:\\Program Files\\ChatGPT\\ChatGPT.exe']) {
    assert.equal(isDesktop(path),false);
  }
});

test('existing profiles do not trigger any login registration on startup', () => {
  for(const autoStart of [false,true]){
    const f=fixture({autoStart});
    f.tick(true);
    assert.equal(f.life.active(),true);
    assert.equal(f.life.closeToTray(),true);
    assert.deepEqual(f.counts(),[0,false]);
    assert.deepEqual(f.writes,[]);
    assert.equal(f.life.autoStart(),false);
    f.save({closeToTray:false});
    assert.equal(f.life.closeToTray(),false);
    assert.equal(f.writes.length,0);
  }
});

test('explicit changes target this executable and a failed change is reported', () => {
  const f=fixture();
  f.save({autoStart:true});
  assert.equal(f.life.autoStart(),true);
  assert.equal(f.writes.length,1);
  assert.deepEqual(f.writes[0],{path:process.execPath,args:[],name:'local.opentokenmonitor.workday',openAtLogin:true});
  f.save({closeToTray:false});
  f.save({autoStart:false});
  assert.equal(f.writes.length,2);
  assert.equal(f.life.autoStart(),false);
  f.app.setLoginItemSettings=()=>{};
  assert.throws(()=>f.save({autoStart:true}),/登录/);
  assert.equal(f.life.autoStart(),false);
});

test('follow waits in the tray and changes windows only on transitions', () => {
  const f=fixture({autoStart:true,followCodex:true});
  assert.equal(f.life.active(),false);
  assert.equal(f.life.waitInTray(),true);
  assert.deepEqual(f.counts(),[1,true]);
  assert.equal(f.writes.length,0);
  const collector=[];
  f.life.onActivity(v=>collector.push(v));
  f.tick(false);
  f.tick(true);
  f.tick(true);
  assert.equal(f.visible(),true);
  f.tick(false); // short relaunch gap
  f.tick(true);
  f.tick(null);  // indeterminate probe
  assert.deepEqual(f.events,[true,'show']);
  f.tick(false);
  f.tick(false);
  f.tick(false);
  assert.deepEqual(f.events,[true,'show',false,'hide']);
  assert.deepEqual(collector,[true,false]);
  f.app.emit('before-quit');
  f.tick(true);
  assert.equal(f.counts()[1],false);
  assert.equal(f.visible(),false);
});

const first={autoStart:true,followCodex:true,closeToTray:true};
test('both platforms register once on first launch; waiting for Codex does not hide setup',()=>{
  for(const platform of ['darwin','win32']){
    const f=fixture(first,false,{platform,initialize:()=>true});
    f.life.start();
    assert.equal(f.life.active(),false);
    assert.equal(f.life.waitInTray(),false);
    assert.equal(f.life.closeToTray(),true);
    assert.equal(f.life.autoStart(),true);
    assert.equal(f.life.loginNotice(),'');
    assert.equal(f.writes.length,1);
    if(platform==='darwin') assert.deepEqual(f.writes[0],{openAtLogin:true});
    f.tick(false); f.tick(false);
    assert.deepEqual(f.events,[]);
    f.tick(true); f.tick(false); f.tick(false);
    assert.deepEqual(f.events,[true,'show',false,'hide']);
    f.save({autoStart:false});
    assert.equal(f.life.autoStart(),false);
    assert.equal(f.writes.length,2);
  }
});

test('first launch respects OS opt-outs and never registers a development build',()=>{
  const configurations=[
    app=>{app.isPackaged=false;},
    app=>{app.getLoginItemSettings=()=>({openAtLogin:true});},
    app=>{app.getLoginItemSettings=()=>({openAtLogin:false,
      launchItems:[{name:'local.opentokenmonitor.workday',enabled:false}]});}
  ];
  for(const configure of configurations) {
    const f=fixture(first,true,{initialize:()=>true,configure});
    assert.deepEqual(f.writes,[]);
  }
});

test('a failed registration does not prevent the first window or pretend to be on',()=>{
  const f=fixture(first,false,{initialize:()=>true,configure(app){
    app.setLoginItemSettings=()=>{throw Error('test only');};
  }});
  assert.equal(f.life.waitInTray(),false);
  assert.equal(f.life.autoStart(),false);
  assert.match(f.life.loginNotice(),/登录/);
  const blocked=fixture(first,false,{initialize:()=>{throw Error('unwritable profile');}});
  assert.equal(blocked.life.waitInTray(),false);
  assert.deepEqual(blocked.writes,[]);
});

test('macOS pending approval is preserved and reported, not silently canceled',()=>{
  let status='not-registered';
  const writes=[];
  const f=fixture(first,true,{platform:'darwin',initialize:()=>true,configure(app){
    app.getLoginItemSettings=()=>({status,openAtLogin:status==='enabled'});
    app.setLoginItemSettings=op=>{writes.push(op);status='requires-approval';};
  }});
  assert.deepEqual(writes,[{openAtLogin:true}]);
  assert.equal(f.life.autoStart(),false);
  assert.match(f.life.loginNotice(),/登录项/);
  status='enabled';
  assert.equal(f.life.autoStart(),true);
  assert.equal(f.life.loginNotice(),'');
});

test('an indeterminate startup probe leaves the application visible',()=>{
  const f=fixture(first,null,{platform:'darwin'});
  assert.equal(f.life.waitInTray(),false);
  assert.equal(f.life.active(),true);
  f.tick(null);
  assert.equal(f.life.active(),true);
  f.tick(false); f.tick(false);
  assert.equal(f.life.active(),false);
});

test('the AppKit probe uses the exact Codex desktop bundle, not executable names',()=>{
  const bundles=[];
  let count=0;
  const lib={func(name){
    if(name==='objc_getClass'||name==='sel_registerName')return s=>s;
    assert.equal(name,'objc_msgSend');
    return (receiver,selector,arg)=>{
      if(receiver==='NSString'&&selector==='stringWithUTF8String:')return arg;
      if(receiver==='NSRunningApplication'&&selector==='runningApplicationsWithBundleIdentifier:'){
        bundles.push(arg);
        return count===null ? 0 : 'results';
      }
      if(receiver==='results'&&selector==='count')return count;
      throw Error('unexpected selector: '+selector);
    };
  }};
  const probe=macDesktopProbe({load:()=>lib});
  assert.equal(probe(),false);
  count=1n;
  assert.equal(probe(),true);
  count=null;
  assert.equal(probe(),null);
  assert.deepEqual(bundles,Array(3).fill('com.openai.codex'));
});

test('follow and login are independent and the active collector can be resumed by hand', () => {
  const f=fixture({followCodex:true},true);
  assert.equal(f.life.active(),true);
  assert.deepEqual(f.events,[]);
  f.tick(false);
  f.tick(false);
  assert.equal(f.life.active(),false);
  f.save({followCodex:false});
  assert.equal(f.life.active(),true);
  assert.equal(f.counts()[1],false);
  assert.equal(f.writes.length,0);
  f.save({followCodex:true});
  assert.equal(f.life.active(),false);
  f.life.stop();
  assert.equal(f.counts()[1],false);
});

test('a different upstream seam fails closed',()=>{
  assert.throws(()=>patchLifecycle('not the work edition'),/lifecycle/i);
});

test('the staged app can be reopened from the Mac menu bar and never intercepts Cmd+Q',t=>{
  const fs=require('node:fs'), path=require('node:path'), vm=require('node:vm');
  const {upstream}=require('../../../upstream.js');
  const root=fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'workday-shell-')));
  const app=path.join(root,'src','electron');
  const files=['main.js','preload.js','renderer/index.html','renderer/styles.css','renderer/app.js'];
  fs.mkdirSync(path.join(app,'renderer'),{recursive:true});
  t.after(()=>{
    for(const name of files)fs.unlinkSync(path.join(app,name));
    for(const dir of [path.join(app,'renderer'),app,path.dirname(app),root])fs.rmdirSync(dir);
  });
  for(const name of files)fs.copyFileSync(upstream('src/electron/'+name),path.join(app,name));
  require('../widget.cjs').applyOverlay(root);
  const source=fs.readFileSync(path.join(app,'main.js'),'utf8');
  assert.ok(source.includes('applyMacActivationPolicy({ mainWindowVisible: !holdFirstWorkdayWindow });'));
  let focus=0;
  const context={quitRequested:false,settings:{},mainWindow:{isDestroyed:()=>false,isVisible:()=>false},
    focusExistingWindow:()=>{focus++;},workdayLifecycle:{closeToTray:()=>false}};
  const handler=event=>{
    const head=event==="activate"?"app.on('activate', ":"win.on('close', ";
    const start=source.indexOf(head)+head.length;
    return vm.runInNewContext('('+source.slice(start,source.indexOf('\n  });',start)+4)+')',context);
  };
  handler('activate')();
  assert.equal(focus,1);
  context.quitRequested=true;
  handler('close')({preventDefault:()=>assert.fail('native quit canceled')});
});
