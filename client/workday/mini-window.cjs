'use strict';

// Resize the existing BrowserWindow without destroying its view or treating
// transient mini bounds as the next startup size.
function fit(box,area){
  if(!area)return {...box};
  const x=Math.max(area.x,Math.min(box.x,area.x+area.width-box.width));
  const y=Math.max(area.y,Math.min(box.y,area.y+area.height-box.height));
  return {...box,x,y};
}
function createMini({widget,area,limits,restoreWindow,applySettings,stopSaving,saveSoon}){
  const saved=new WeakMap();
  const active=win=>!!win&&saved.has(win);
  function set(enabled){
    const win=widget();
    if(!win||win.isDestroyed())return false;
    const previous=saved.get(win);
    if(typeof enabled!=='boolean'||enabled===!!previous)return !!previous;
    stopSaving();
    if(enabled){
      const maximized=win.isMaximized();
      const normal=maximized?win.getNormalBounds():win.getBounds();
      const zoom=win.webContents.getZoomFactor();
      const state={normal,maximized,maximizable:win.isMaximizable()};
      saved.set(win,state);
      try{
        if(maximized)win.unmaximize();
        const width=Math.max(316*zoom,Math.min(normal.width,400*zoom));
        const box=fit({...normal,width:Math.round(width),height:Math.round(46*zoom)},area(normal));
        win.setMaximizable(false);
        win.setResizable(true);
        win.setMinimumSize(1,1);
        win.setMaximumSize(box.width,box.height);
        win.setBounds(box);
        win.setMinimumSize(box.width,box.height);
        win.setResizable(false);
        state.mini=win.getBounds();
        return true;
      }catch{
        // Restore all native flags even when a window manager refuses a size.
        return set(false);
      }
    }
    const current=win.getBounds(), origin=previous.mini||current;
    const normal=previous.normal;
    const target=fit({...normal,x:normal.x+current.x-origin.x,y:normal.y+current.y-origin.y},area(current));
    win.setMaximizable(previous.maximizable);
    restoreWindow(win,target,limits);
    saved.delete(win);
    applySettings();
    if(previous.maximized)win.maximize();
    else saveSoon();
    return false;
  }
  return {active,set};
}
module.exports={createMini,fit};
