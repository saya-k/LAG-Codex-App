'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('workday',Object.freeze({
  read:(date='')=>ipcRenderer.invoke('workday:read',date),
  append:input=>ipcRenderer.invoke('workday:append',input),
  exportWord:(date,revision)=>ipcRenderer.invoke('workday:export',date,revision)
}));
