'use strict';

// Windows Store Codex can use ChatGPT.exe for the desktop shell. Its CLI is
// resources\codex.exe, and the ordinary ChatGPT app has another package family.
function isDesktop(file) {
  return /\\WindowsApps\\OpenAI\.Codex_[^\\]+__2p2nqsd0c76g0\\app\\(?:ChatGPT|Codex)\.exe$/i.test(file);
}

// Reuse the Electron distribution's Windows bindings. No shell polling,
// command lines, service, scheduled task or separate always-on helper.
function desktopProbe(koffi) {
  const kernel = koffi.load('kernel32.dll');
  const snapshot = kernel.func('intptr_t __stdcall CreateToolhelp32Snapshot(uint32_t, uint32_t)');
  const first = kernel.func('int __stdcall Process32FirstW(intptr_t, void *)');
  const next = kernel.func('int __stdcall Process32NextW(intptr_t, void *)');
  const open = kernel.func('intptr_t __stdcall OpenProcess(uint32_t, int, uint32_t)');
  const image = kernel.func('int __stdcall QueryFullProcessImageNameW(intptr_t, uint32_t, void *, void *)');
  const session = kernel.func('int __stdcall ProcessIdToSessionId(uint32_t, void *)');
  const close = kernel.func('int __stdcall CloseHandle(intptr_t)');
  const record = koffi.struct({
    dwSize:'uint32_t', cntUsage:'uint32_t', th32ProcessID:'uint32_t',
    th32DefaultHeapID:'uintptr_t', th32ModuleID:'uint32_t', cntThreads:'uint32_t',
    th32ParentProcessID:'uint32_t', pcPriClassBase:'int32_t', dwFlags:'uint32_t',
    szExeFile:koffi.array('uint16_t',260)
  });
  const nameOffset = koffi.offsetof(record,'szExeFile');
  const pidOffset = koffi.offsetof(record,'th32ProcessID');
  const data = Buffer.alloc(koffi.sizeof(record));
  const sid = Buffer.alloc(4), own = Buffer.alloc(4);
  const path = Buffer.alloc(2048), length = Buffer.alloc(4);
  data.writeUInt32LE(data.length);
  if (!session(process.pid,own)) throw new Error('No desktop session');
  return () => {
    const list = snapshot(0x2,0); // TH32CS_SNAPPROCESS
    if (Number(list) === -1) return null;
    try {
      if (!first(list,data)) return null;
      do {
        const name = data.toString('utf16le',nameOffset,nameOffset+520).split('\0',1)[0];
        if (!/^(ChatGPT|Codex)\.exe$/i.test(name)) continue;
        const pid = data.readUInt32LE(pidOffset);
        if (!session(pid,sid) || !sid.equals(own)) continue;
        const handle = open(0x1000,0,pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (!handle) continue;
        try {
          length.writeUInt32LE(path.length/2);
          if (image(handle,0,path,length) && isDesktop(path.toString('utf16le',0,2*length.readUInt32LE()))) {
            return true;
          }
        } finally { close(handle); }
      } while(next(list,data));
      return false;
    } finally { close(list); }
  };
}

// The macOS shell can be named Codex or ChatGPT. The running bundle ID is
// stable across both names and excludes CLI, helpers and standalone ChatGPT.
function macDesktopProbe(koffi) {
  const appKit=koffi.load('/System/Library/Frameworks/AppKit.framework/AppKit');
  const objc=koffi.load('/usr/lib/libobjc.A.dylib');
  const ptr='uintptr_t';
  const cls=objc.func('objc_getClass',ptr,['str']);
  const sel=objc.func('sel_registerName',ptr,['str']);
  const string=objc.func('objc_msgSend',ptr,[ptr,ptr,'str']);
  const object=objc.func('objc_msgSend',ptr,[ptr,ptr,ptr]);
  const get=objc.func('objc_msgSend',ptr,[ptr,ptr]);
  const NSString=cls('NSString'), NSRunningApplication=cls('NSRunningApplication');
  const utf8=sel('stringWithUTF8String:'), count=sel('count');
  const running=sel('runningApplicationsWithBundleIdentifier:');
  function probe() {
    if (!NSString || !NSRunningApplication) return null;
    const bundle=string(NSString,utf8,'com.openai.codex');
    const apps=bundle && object(NSRunningApplication,running,bundle);
    return apps ? Number(get(apps,count)) > 0 : null;
  }
  // Keep the framework loaded for command-line smoke tests as well as Electron.
  return Object.assign(probe,{appKit});
}

function createLifecycle({
  app,widget,getPreferences,onChange,initialize,
  platform=process.platform,probe,schedule=setInterval,cancel=clearInterval
}) {
  let watching, active=true, closeToTray=true, misses=0, observer, started=false;
  let showSetup=false, loginFailed=false, approval=false;
  const supported=platform==='win32'||platform==='darwin';
  const login=platform==='win32'
    ? {name:'local.opentokenmonitor.workday',path:process.execPath,args:[]} : {};
  function autoStart() {
    if (!supported) return false;
    try {
      const item=app.getLoginItemSettings(login);
      approval=item.status==='requires-approval';
      const enabled=item.openAtLogin===true && item.executableWillLaunchAtLogin!==false && !approval;
      if (enabled) loginFailed=false;
      return enabled;
    }
    catch { return false; }
  }
  function loginNotice() {
    if (approval) return '请在系统设置 → 通用 → 登录项中允许工作版启动。';
    return loginFailed ? '登录启动未启用，请检查系统登录项设置。' : '';
  }
  function updateLogin(enabled) {
    if (!supported) throw new Error('此系统不支持登录时启动。');
    const previous = autoStart();
    try {
      app.setLoginItemSettings({...login,openAtLogin:enabled});
      if (autoStart() !== enabled && !(enabled && approval)) throw new Error('Registration mismatch');
      loginFailed=false;
    } catch (error) {
      try { app.setLoginItemSettings({...login,openAtLogin:previous}); }
      catch { /* Report the original registration failure. */ }
      throw new Error('无法修改登录时启动，请检查系统启动应用设置。',{cause:error});
    }
  }
  function firstLaunch(prefs) {
    if (!initialize) return;
    try {
      showSetup=initialize();
      if (!showSetup || !prefs.autoStart || !supported || !app.isPackaged) return;
      const item=app.getLoginItemSettings(login);
      // Never override a previous explicit OS decision, even after new install.
      if (item.openAtLogin || item.status==='requires-approval' ||
          item.launchItems?.some(i=>i.name===login.name && !i.enabled)) return;
      app.setLoginItemSettings({...login,openAtLogin:true});
      loginFailed=!autoStart();
    } catch {
      // An unwritable profile or rejected registration cannot prevent startup.
      showSetup=true;
      loginFailed=true;
    }
  }
  function detect() {
    try {
      if (!probe) probe=(platform==='darwin'?macDesktopProbe:desktopProbe)(require('koffi'));
      return probe();
    } catch { return null; }
  }
  function transition(next) {
    if (next === active) return;
    active=next;
    observer?.(active);
    onChange?.(active);
    const win=widget();
    if (!win || win.isDestroyed()) return;
    if (!active && win.isVisible()) win.hide();
    else if (active && !win.isVisible()) win.showInactive();
  }
  function poll() {
    const found=detect();
    if (found !== false) misses=0;
    if (found === true) transition(true);
    // A normal upgrade or quick restart need not hide and show the panel.
    else if (found === false && ++misses === 2) transition(false);
  }
  function stop() {
    if (watching !== undefined) cancel(watching);
    watching=undefined;
    misses=0;
  }
  function follow(enabled,present) {
    stop();
    if (enabled) {
      watching=schedule(poll,4000);
      watching.unref?.();
    }
    if (!started) active=present;
    else transition(present);
  }
  function start() {
    if (started) return;
    const prefs=getPreferences();
    firstLaunch(prefs);
    closeToTray=prefs.closeToTray !== false;
    const enabled=supported && prefs.followCodex === true;
    follow(enabled,!enabled || detect() !== false);
    started=true;
    app.once('before-quit',stop);
  }
  function apply(next,prev) {
    const changed=next.followCodex !== prev.followCodex;
    const present=changed && next.followCodex
      ? (supported ? detect() : null) : true;
    if (present === null) throw new Error('无法检测 Codex 桌面程序，未启用跟随。');
    if (next.autoStart !== prev.autoStart) updateLogin(next.autoStart === true);
    closeToTray=next.closeToTray !== false;
    if (changed) follow(next.followCodex === true,present);
  }
  return {start,stop,apply,autoStart,loginNotice,active:()=>active,closeToTray:()=>closeToTray,
    waitInTray:()=>!showSetup && !active,
    onActivity(callback) { observer=callback; }};
}

// Apply only to the staged work edition after its offline settings overlay.
// Native tray commands (including explicit Quit) remain available when waiting.
function patchLifecycle(source) {
  let s=source;
  function edit(anchor,replacement) {
    const index=s.indexOf(anchor);
    if (index < 0 || index !== s.lastIndexOf(anchor)) throw new Error('Unexpected lifecycle seam: '+anchor);
    s=s.slice(0,index)+replacement+s.slice(index+anchor.length);
  }
  const name="const APP_NAME = 'LAG Codex';";
  edit(name,name+'\nlet workdayLifecycle, holdFirstWorkdayWindow=false;');
  const local='function workLocal(settings) {\n  return {\n    ...settings,';
  edit(local,local+'\n    showTrayIcon: true,');
  const attach="require('../../workday/main.cjs').attach(() => latestStats, () => mainWindow);";
  edit(attach,[
    "workdayLifecycle = require('../../workday/main.cjs').attach(() => latestStats, () => mainWindow, {",
    '    area: bounds => screen.getDisplayMatching(bounds).workArea, limits: WINDOW_LIMITS,',
    '    restoreWindow: restoreFloatingBubbleWindow, applySettings: applyWindowSettings,',
    '    stopSaving: stopPersistBoundsTimer, saveSoon: persistBoundsSoon',
    '  });',
    '  holdFirstWorkdayWindow = workdayLifecycle.waitInTray();',
    '  workdayLifecycle.onActivity(active => {',
    '    if (process.platform === "darwin") applyMacActivationPolicy({ mainWindowVisible: active });',
    '    if (active) startLocalCollector();',
    '    else stopLocalCollector();',
    '  });'
  ].join('\n'));
  // Mini dimensions must not replace the normal window bounds or be undone
  // by the upstream popover, window settings or keyboard zoom handlers.
  for (const fn of ['persistBoundsSoon','applyWindowSettings','restoreWindowSizeLimits',
    'scheduleFloatingBubbleAutoCollapse','handleZoomShortcut']){
    const head='function '+fn+'('+(fn==='handleZoomShortcut'?'event, input':'')+') {';
    edit(head,head+'\n  if (workdayLifecycle?.mini.active(mainWindow)) return;');
  }
  const start='function startLocalCollector() {\n  stopLocalCollector();';
  edit(start,start+'\n  if (workdayLifecycle && !workdayLifecycle.active()) return;');
  const load='function loadWindowFile(target, options = {}) {';
  edit(load,load+'\n  const waitForCodex = holdFirstWorkdayWindow;\n  holdFirstWorkdayWindow = false;');
  edit('if (settings?.trayMode) return; // stay hidden until tray click',
    'if (settings?.trayMode || waitForCodex) return; // wait for the desktop or a tray click');
  edit("...(settings?.trayMode ? { windowHidden: '1' } : {}),",
    "...(settings?.trayMode || holdFirstWorkdayWindow ? { windowHidden: '1' } : {}),");
  edit('  applyMacActivationPolicy();\n  createWindow();',
    '  applyMacActivationPolicy({ mainWindowVisible: !holdFirstWorkdayWindow });\n  createWindow();');
  // An event launch must not steal focus from the running copy.
  const second = "app.on('second-instance', focusExistingWindow);";
  edit(second, [
    "app.on('second-instance', (event,args,...rest) => {",
    "  if (process.platform === 'win32' && args?.includes('--workday-follow-codex')) return;",
    "  focusExistingWindow(event,args,...rest);",
    "});"
  ].join('\n'));
  // Finder can reactivate the waiting app instead of spawning a second instance.
  const activate="  app.on('activate', () => {";
  edit(activate,activate+'\n    if (!quitRequested && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) return focusExistingWindow();');
  const closeEvent="  ipcMain.on('window:close', (event) => {";
  edit(closeEvent+'\n    if (settings?.trayMode) {',
    closeEvent+'\n    if (settings?.trayMode && workdayLifecycle.closeToTray()) {');
  const onClose='    const action = mainWindowCloseAction(settings, { platform: process.platform });';
  edit(onClose,[
    '    if (workdayLifecycle && !workdayLifecycle.closeToTray()) {',
    '      event.preventDefault();',
    '      requestAppQuit();',
    '      return;',
    '    }',onClose
  ].join('\n'));
  return s;
}

module.exports={createLifecycle,patchLifecycle,isDesktop,desktopProbe,macDesktopProbe};
