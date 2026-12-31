'use strict';

// Inspect only top-level windows on this desktop. A packaged Codex renderer,
// the CLI and the separate ChatGPT application do not count as Codex windows.
function codexWindowProbe(koffi, isDesktop) {
  const user = koffi.load('user32.dll'), kernel = koffi.load('kernel32.dll');
  const visitor = koffi.proto('__stdcall', 'int', ['intptr_t', 'intptr_t']);
  const enumerate = user.func('EnumWindows', 'int', [koffi.pointer(visitor), 'intptr_t']);
  const visible = user.func('int __stdcall IsWindowVisible(intptr_t)');
  const minimized = user.func('int __stdcall IsIconic(intptr_t)');
  const owner = user.func('intptr_t __stdcall GetWindow(intptr_t, uint32_t)');
  const style = user.func('int32_t __stdcall GetWindowLongW(intptr_t, int)');
  const getClass = user.func('int __stdcall GetClassNameW(intptr_t, void *, int)');
  const pidOf = user.func('uint32_t __stdcall GetWindowThreadProcessId(intptr_t, void *)');
  const input = user.func('intptr_t __stdcall OpenInputDesktop(uint32_t, int, uint32_t)');
  const closeDesktop = user.func('int __stdcall CloseDesktop(intptr_t)');
  const open = kernel.func('intptr_t __stdcall OpenProcess(uint32_t, int, uint32_t)');
  const image = kernel.func('int __stdcall QueryFullProcessImageNameW(intptr_t, uint32_t, void *, void *)');
  const close = kernel.func('int __stdcall CloseHandle(intptr_t)');
  const id = Buffer.alloc(4), size = Buffer.alloc(4);
  const className = Buffer.alloc(192), file = Buffer.alloc(4096);
  return () => {
    const desk = input(0, 0, 1);
    if (!desk) return null; // secure desktop / session unavailable
    closeDesktop(desk);
    let found = false, uncertain = false;
    const complete = enumerate(h => {
      try {
        if ((!visible(h) && !minimized(h)) || owner(h, 4) || (style(h,-20) & 0x80)) return 1;
        const n = getClass(h, className, className.length/2);
        if (!n) { uncertain = true; return 1; }
        if (!className.toString('utf16le',0,2*n).startsWith('Chrome_WidgetWin_')) return 1;
        if (!pidOf(h,id)) { uncertain = true; return 1; }
        const p = open(0x1000,0,id.readUInt32LE()); // PROCESS_QUERY_LIMITED_INFORMATION
        if (!p) { uncertain = true; return 1; }
        try {
          size.writeUInt32LE(file.length/2);
          if (!image(p,0,file,size)) { uncertain = true; return 1; }
          found = isDesktop(file.toString('utf16le',0,2*size.readUInt32LE()));
          return found ? 0 : 1;
        } finally { close(p); }
      } catch { uncertain = true; return 0; }
    }, 0);
    return found ? true : (!complete || uncertain ? null : false);
  };
}

// Only arm after seeing a real window with startup enabled. A manually opened
// app, a failed task registration and a transient restart must remain usable.
function makeCodexExitCheck({ enabled, probe, busy, quit }) {
  let armed = false, absent = null, last = null, requested = false;
  return function check(now) {
    if (requested) return;
    try {
      if (last === null || now < last || now - last > 2800) absent = null;
      last = now;
      if (enabled() !== true) { armed = false; absent = null; return; }
      const present = probe();
      if (present === true) armed = true;
      if (present !== false || !armed || busy()) { absent = null; return; }
      if (absent === null) { absent = now; return; }
      if (now - absent < 4000) return;
      // A fast relaunch, a pending update or an opt-out cancels this quit.
      if (enabled() !== true) { armed = false; absent = null; return; }
      if (probe() !== false || busy()) { absent = null; return; }
      requested = true;
      quit();
    } catch { absent = null; } // Unknown state: keep the app open.
  };
}

function attachCodexFollowExit({
  app, BrowserWindow, widget, options, updates, hasWork, canExit,
  platform=process.platform, probe, clock=()=>performance.now(), schedule=setInterval, cancel=clearInterval
}) {
  if (platform !== 'win32' || typeof canExit !== 'function') return;
  if (!probe) {
    try {
      const {isDesktop} = require('./lifecycle.cjs');
      probe = codexWindowProbe(require('koffi'), isDesktop);
    } catch { return; }
  }
  const check = makeCodexExitCheck({
    enabled: () => options.read().followCodex === true && canExit() === true,
    probe,
    busy: () => {
      if (hasWork() || updates.locked() ||
          ['checking','downloading','installing'].includes(updates.state().phase)) return true;
      const main = widget();
      if (!main || main.isDestroyed() || !main.isEnabled()) return true;
      return BrowserWindow.getAllWindows().some(w => w !== main && !w.isDestroyed() &&
        (w.isVisible() || w.isMinimized()) && w.isFocusable());
    },
    // Existing before-quit handlers close records and stop collectors.
    quit: () => app.quit()
  });
  const poll = () => check(clock());
  const timer = schedule(poll, 1000);
  timer.unref?.();
  app.once('before-quit', () => cancel(timer));
  poll();
}

module.exports = { attachCodexFollowExit, makeCodexExitCheck, codexWindowProbe };
