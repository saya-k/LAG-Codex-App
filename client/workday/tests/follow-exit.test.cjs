'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { isDesktop } = require('../lifecycle.cjs');
const { codexWindowProbe, makeCodexExitCheck, attachCodexFollowExit } = require('../follow-exit.cjs');

// A deterministic desktop, including minimized, owned and unrelated HWNDs.
// No Electron processes, real windows, OS tasks or interactive input in CI.
const shell = 'C:\\Program Files\\WindowsApps\\OpenAI.Codex_26_x64__2p2nqsd0c76g0\\app\\';
function desktop() {
  const state = { windows: [], opened: 0, closed: 0, desks: 0, unlocked: true };
  const api = {
    OpenInputDesktop: () => state.unlocked ? 1 : 0,
    CloseDesktop: () => ++state.desks,
    EnumWindows(fn) {
      for (const win of state.windows) if (!fn(win)) return 0;
      return state.incomplete ? 0 : 1;
    },
    IsWindowVisible: w => !w.hidden,
    IsIconic: w => !!w.minimized,
    GetWindow: w => w.owner || 0,
    GetWindowLongW: w => w.tool ? 0x80 : 0,
    GetClassNameW(w, buf) {
      if (w.classError) return 0;
      return buf.write(w.other ? 'Notepad' : 'Chrome_WidgetWin_1', 'utf16le') / 2;
    },
    GetWindowThreadProcessId(w, buf) {
      buf.writeUInt32LE(state.windows.indexOf(w) + 1);
      return w.noPid ? 0 : 1;
    },
    OpenProcess(flags, inherit, pid) {
      const w = state.windows[pid-1];
      if (w.denied) return 0;
      state.opened++;
      return w;
    },
    QueryFullProcessImageNameW(w, flags, buf, size) {
      if (w.readError) return 0;
      if (w.stale) throw Error('process ended');
      size.writeUInt32LE(buf.write(w.file || shell + 'ChatGPT.exe','utf16le') / 2);
      return 1;
    },
    CloseHandle: () => ++state.closed
  };
  const koffi = {
    proto: () => 'visitor', pointer: s => s,
    load: () => ({ func: signature => api[signature.split('(')[0].split(' ').pop()] })
  };
  state.probe = codexWindowProbe(koffi,isDesktop);
  return state;
}

test('one remaining or minimized Codex window counts; CLI, chat, popups and tools do not', () => {
  const d = desktop();
  d.windows = [
    {file:shell+'resources\\codex.exe'}, {file:shell.replace('OpenAI.Codex_','OpenAI.ChatGPT_')+'ChatGPT.exe'},
    {hidden:true}, {owner:1}, {tool:true}, {other:true}
  ];
  assert.equal(d.probe(), false);
  d.windows.push({hidden:true,minimized:true,file:shell+'Codex.exe'}, {});
  assert.equal(d.probe(), true);
  d.windows.pop();
  assert.equal(d.probe(), true);
  d.windows.pop();
  assert.equal(d.probe(), false);
  assert.equal(d.opened, d.closed);
  assert.equal(d.desks, 4);
});

test('access errors and incomplete enumeration are never proof of a closed desktop', () => {
  const d = desktop();
  d.unlocked = false;
  assert.equal(d.probe(), null);
  d.unlocked = true;
  d.incomplete = true;
  assert.equal(d.probe(), null);
  d.incomplete = false;
  for (const key of ['noPid','denied','readError','stale','classError']) {
    d.windows = [{[key]:true}];
    assert.equal(d.probe(), null, key);
  }
  d.windows = [{denied:true}, {}];
  assert.equal(d.probe(), true);
  assert.equal(d.opened, d.closed);
});

test('last-window guard waits four seconds, survives interruptions and requests one graceful quit', () => {
  const scenarios = [
    ['never observed','--------',0], ['still open','+++++++',0], ['not yet','+----',0],
    ['final window gone','+-----',1], ['only once','+---------',1], ['reopened','+----++---',0],
    ['sleep gap','+---s--',0], ['unknown','+---?---',0], ['exception','+---!---',0],
    ['busy','+--bb----',0], ['busy then idle','+--bb-----',1], ['off disarms','+--d-------',0],
    ['rearm after opt-in','+--d---+-----',1], ['desktop returned at last check','+----r',0],
    ['work began at last check','+----w',0], ['opted out at last check','+----x',0]
  ];
  for (const [name, sequence, expected] of scenarios) {
    let now = 0, mark, quits = 0, probes, opts, work;
    const check = makeCodexExitCheck({
      enabled: () => mark !== 'd' && !(mark === 'x' && ++opts > 1),
      busy: () => mark === 'b' || (mark === 'w' && ++work > 1),
      probe() {
        if (mark === '!') throw Error('test');
        return mark === '?' ? null : mark === '+' || (mark === 'r' && ++probes > 1);
      },
      quit: () => quits++
    });
    for (mark of sequence) {
      now += mark === 's' ? 32000 : 1000;
      probes = opts = work = 0;
      check(now);
    }
    assert.equal(quits,expected,name);
  }
});

function fixture(overrides={}) {
  const state = { present:true, enabled:true, registered:true, now:0, probes:0, quits:0 };
  const app = new EventEmitter();
  app.quit = () => { state.quits++; app.emit('before-quit'); };
  const win = {isDestroyed:()=>false, isEnabled:()=>!state.modal};
  attachCodexFollowExit({
    app, platform:'win32', widget:()=>win,
    BrowserWindow:{getAllWindows:()=>[win,...(state.extra || [])]},
    options:{read:()=>({followCodex:state.enabled})},
    updates:{locked:()=>!!state.locked,state:()=>({phase:state.phase||'idle'})},
    hasWork:()=>!!state.work,
    canExit:()=>state.registered,
    probe:()=>{state.probes++;return state.present;},
    clock:()=>state.now,
    schedule(fn,ms) {
      assert.equal(ms,1000);
      state.timer=fn;
      return {unref(){}};
    },
    cancel:()=>{state.timer=null;},
    ...overrides
  });
  state.step=(present,n=1)=>{
    state.present=present;
    for (let i=0;i<n;i++) { state.now+=1000; state.timer?.(); }
  };
  return state;
}

test('only Windows with enabled follow and confirmed startup can exit', () => {
  for (const config of [{platform:'darwin'},{platform:'linux'},{canExit:undefined},{canExit:()=>{throw Error('not ready');}}]) {
    const f=fixture(config);
    f.step(false,8);
    assert.equal(f.probes,0);
    assert.equal(f.quits,0);
  }
  for (const change of [{registered:false},{enabled:false},{registered:undefined},{registered:Promise.resolve(true)}]) {
    const f=fixture();
    Object.assign(f,change);
    f.step(false,7);
    f.enabled=f.registered=true;
    f.step(false,6);
    assert.equal(f.quits,0);
    f.step(true);
    f.step(false,5);
    assert.equal(f.quits,1);
    assert.equal(f.timer,null);
  }
});

test('work, update, disabled widget or secondary window postpone exit until safe', () => {
  const child = {isDestroyed:()=>false,isVisible:()=>false,isMinimized:()=>true,isFocusable:()=>true};
  for (const busy of [{work:true},{locked:true},{modal:true},{extra:[child]},
    {extra:[{...child,isVisible:()=>true,isMinimized:()=>false}]},
    ...['checking','downloading','installing'].map(phase=>({phase}))]) {
    const f=fixture();
    Object.assign(f,busy);
    f.step(false,8);
    assert.equal(f.quits,0);
    Object.assign(f,{work:false,locked:false,modal:false,extra:[],phase:'idle'});
    f.step(false,4);
    assert.equal(f.quits,0);
    f.step(false);
    assert.equal(f.quits,1);
  }
});
