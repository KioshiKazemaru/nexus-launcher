'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// The interface language, read by ui/i18n.js before the page's own scripts run.
contextBridge.exposeInMainWorld('nexusI18n', { lang: ipcRenderer.sendSync('nexus:lang') });

// The sign-in window shown before the main window (main/welcome.cjs): only its
// own channels. Results are unwrapped like in preload.cjs.
const call = channel => async payload => {
  const r = await ipcRenderer.invoke(channel, payload);
  if (!r.ok) throw Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('nexusWelcome', {
  info: call('welcome:info'),
  login: call('welcome:login'),
  skip: call('welcome:skip'),
  quit: call('welcome:quit'),
  onEvent: callback => ipcRenderer.on('welcome-event', (_e, value) => callback(value)),
});
