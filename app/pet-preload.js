'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  keysGet: () => ipcRenderer.invoke('keys:get'),
  ignore: (on) => ipcRenderer.invoke('pet:ignore', !!on),
  drag: (p) => ipcRenderer.invoke('pet:drag', p),
  bounds: () => ipcRenderer.invoke('pet:bounds'),
  panel: (open) => ipcRenderer.invoke('pet:panel', !!open),
  top: (on) => ipcRenderer.invoke('pet:top', !!on),
  wander: (on) => ipcRenderer.invoke('pet:wander', on),
  close: () => ipcRenderer.invoke('pet:close'),
  openApp: () => ipcRenderer.invoke('pet:openApp'),
  chat: (payload) => ipcRenderer.invoke('pet:chat', payload),
  history: () => ipcRenderer.invoke('pet:history'),
  caps: () => ipcRenderer.invoke('pet:caps'),
  nudgeAct: (a) => ipcRenderer.invoke('pet:nudgeAct', a),
  sfxGet: () => ipcRenderer.invoke('sfx:get'), sfxSet: (v) => ipcRenderer.invoke('sfx:set', v), calOpen: () => ipcRenderer.invoke('cal:open'), recGet: () => ipcRenderer.invoke('rec:get'),
  onEvent: (fn) => ipcRenderer.on('pet:event', (_e, m) => fn(m)),
  ttsSpeak: (text, opts) => ipcRenderer.invoke('tts:speak', text, opts || {}),
  ttsCancel: () => ipcRenderer.invoke('tts:cancel'),
  transcribe: (wav, seconds, hint) => ipcRenderer.invoke('stt:transcribe', wav, Number(seconds) || 0, typeof hint === 'string' ? hint : ''),
  abort: () => ipcRenderer.invoke('chat:abort'),
});
