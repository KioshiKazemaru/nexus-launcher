'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// The interface language, read by ui/i18n.js before the page's own scripts run.
contextBridge.exposeInMainWorld('nexusI18n', { lang: ipcRenderer.sendSync('nexus:lang') });

// The friends and chat windows: only the social channels (main.cjs registers
// them with `social: true`). Results are unwrapped like in preload.cjs.
const channels = [
  'friends',
  'openProfile',
  'openChat',
  'chatTabs',
  'friendInfo',
  'chatMessages',
  'chatSend',
  'chatSendImage',
  'chatRetry',
  'chatImage',
  'chatOpenLink',
  'chatViewing',
  'focusMain',
  'setStatus',
  'activity',
  'look',
];

contextBridge.exposeInMainWorld('nexus', {
  // The look of the main window, on each change of it (ui/social-look.js).
  onLook: callback => ipcRenderer.on('social-look', (_e, value) => callback(value)),
  onSocialEvent: callback => ipcRenderer.on('social-event', (_e, value) => callback(value)),
  ...Object.fromEntries(
    channels.map(channel => [
      channel,
      async payload => {
        const r = await ipcRenderer.invoke(channel, payload);
        if (!r.ok) throw Error(r.error);
        return r.data;
      },
    ])
  ),
});
