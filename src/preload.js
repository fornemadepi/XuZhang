'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  call: async (name, ...args) => {
    const r = await ipcRenderer.invoke(name, ...args);
    if (!r.ok) throw new Error(r.error);
    return r.data;
  },
  onProgress: (fn) => ipcRenderer.on('progress', (_e, d) => fn(d)),
  onCloseSave: (fn) => ipcRenderer.on('close:save', async () => {
    ipcRenderer.send('close:ready', await fn());
  }),
});
