'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('polyRec', {
  chunk: (ab) => ipcRenderer.invoke('rec:chunk', ab),
  end: () => ipcRenderer.invoke('rec:end'),
  error: (m) => ipcRenderer.invoke('rec:error', m),
  onStop: (cb) => ipcRenderer.on('rec:stop', () => cb()),
});
