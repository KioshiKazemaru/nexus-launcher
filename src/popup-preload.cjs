'use strict';
// The corner notification (src/main/popups.cjs): a click opens what it is about.
const { contextBridge, ipcRenderer } = require('electron');

// The interface language, read by ui/i18n.js before the page's own scripts run.
contextBridge.exposeInMainWorld('nexusI18n', { lang: ipcRenderer.sendSync('nexus:lang') });

contextBridge.exposeInMainWorld('nexusPopup', {
  click: () => ipcRenderer.invoke('popup:click'),
  close: () => ipcRenderer.invoke('popup:close'),
});
