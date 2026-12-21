// An isolated copy of the real renderer. No IPC bridge, user history or disk access.
const heads=JSON.parse(decodeURIComponent(process.argv.find(s=>s.startsWith('--tour-heads=')).slice(13)));
require('electron').contextBridge.executeInMainWorld({args:[heads],func: heads => {
  const chat = (id,title) => ({id,title,messages:[],created: Date.now()});
  const api = {
    heads: async () => heads,
    loadChats: async () => [chat('intro','새 대화'),chat('idea','브랜드 영상 기획'),chat('project','프로젝트 아이디어')],
    netStatus: async () => ({}), on() {}, onNet() {}
  };
  window.poly = new Proxy(api, {get:(o,k)=>o[k] || (async()=>null)});
}});

