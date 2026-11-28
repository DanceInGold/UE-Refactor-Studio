'use strict';
// Bridge between the UI and the main process. The UI only gets these few functions,
// no direct access to Node.js or the file system.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const listeners = new Map();
ipcRenderer.on('uers:event', (_e, name, payload) => {
  for (const cb of listeners.get(name) || []) { try { cb(payload); } catch (err) { /* ignore errors in a listener */ } }
});

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  call: async (method, args) => {
    const r = await ipcRenderer.invoke('uers:api', method, args || {});
    if (r.ok) return r.value;
    const e = new Error(r.error); if (r.code) e.code = r.code; throw e;
  },
  on: (name, cb) => { if (!listeners.has(name)) listeners.set(name, []); listeners.get(name).push(cb); },
  pickFolder: () => ipcRenderer.invoke('uers:pickFolder'),
  reveal: (p) => ipcRenderer.invoke('uers:reveal', p),
  openSample: () => ipcRenderer.invoke('uers:openSample'),
  setTheme: (theme) => ipcRenderer.send('uers:setTheme', theme),
  setLang: (lang) => ipcRenderer.send('uers:setLang', lang),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (e) { return null; } },
});
