// Sandboxed, so CommonJS. The page gets these calls and nothing else from the shell.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('erzaDesktop', {
  show: () => ipcRenderer.invoke('erza:show'),
  startAtLogin: () => ipcRenderer.invoke('erza:start-at-login'),
  setStartAtLogin: (on) => ipcRenderer.invoke('erza:set-start-at-login', on === true),
});
