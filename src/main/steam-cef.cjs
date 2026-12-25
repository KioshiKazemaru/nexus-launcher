'use strict';
const { t } = require('../../ui/i18n.js');
// Sending Steam messages through the running Steam client, without its windows.
//
// Steam has no Web API for sending, and a second sign-in to Steam's chat
// servers shows the account offline in a running client (see chat.cjs). The
// client's own UI runs in Chromium (steamwebhelper); with the file
// ".cef-enable-remote-debugging" in the Steam folder it opens the DevTools
// protocol on 127.0.0.1:8080. Nexus calls there what the client's "Send"
// button calls: g_FriendsUIApp.ChatStore.GetFriendChat(id).SendChatMessageInternal.
// The port is local only, but any program on this PC can use it while it is on.

const fs = require('node:fs');
const path = require('node:path');

const PORT = 8080;
const FLAG = '.cef-enable-remote-debugging';
const STEAM_ID_BASE = 76561197960265728n;

function flagPath(steamDir) {
  return path.join(steamDir, FLAG);
}
function enabled(steamDir) {
  try {
    return !!steamDir && fs.existsSync(flagPath(steamDir));
  } catch {
    return false;
  }
}
function enable(steamDir) {
  if (!steamDir) throw Error(t('Папка Steam не найдена'));
  fs.writeFileSync(flagPath(steamDir), '');
}

// The Steam client's shared JS context, if the port is open.
async function target(fetchImpl = fetch) {
  const r = await fetchImpl(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(1500) }).catch(
    () => null
  );
  if (!r?.ok) return null;
  const list = await r.json().catch(() => []);
  const t = (Array.isArray(list) ? list : []).find(x => x?.title === 'SharedJSContext');
  const url = String(t?.webSocketDebuggerUrl || '');
  // Only the local Steam client.
  if (!/^ws:\/\/(127\.0\.0\.1|localhost):8080\/devtools\/page\/[\w-]+$/.test(url)) return null;
  if (!/^https:\/\/steamloopback\.host\//.test(String(t.url || ''))) return null;
  return url;
}

function evaluate(url, expression, { WebSocketImpl = globalThis.WebSocket, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocketImpl(url);
    const timer = setTimeout(() => (ws.close(), reject(Error(t('клиент Steam не ответил')))), timeout);
    ws.onerror = () => (clearTimeout(timer), reject(Error(t('клиент Steam не ответил'))));
    ws.onopen = () =>
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true, awaitPromise: true },
        })
      );
    ws.onmessage = m => {
      let r;
      try {
        r = JSON.parse(String(m.data));
      } catch {
        return;
      }
      if (r.id !== 1) return;
      clearTimeout(timer);
      ws.close();
      if (r.result?.exceptionDetails)
        reject(
          Error(
            t('клиент Steam:') +
              ' ' +
              (r.result.exceptionDetails.exception?.description || t('ошибка')).split('\n')[0]
          )
        );
      else resolve(r.result?.result?.value);
    };
  });
}

// The expression run in the client. The text goes in as a JSON string; brackets
// are escaped, so Steam shows the text as typed and not as BBCode.
function sendExpression(accountId, text) {
  const body = JSON.stringify(String(text).replace(/\[/g, '\\['));
  return `(async () => {
  const app = window.g_FriendsUIApp;
  if (!app?.ChatStore?.GetFriendChat || !app.FriendStore?.self?.accountid) return { error: 'notready' };
  const chat = app.ChatStore.GetFriendChat(${Number(accountId)}, true);
  if (!chat?.SendChatMessageInternal) return { error: 'nochat' };
  const r = await chat.SendChatMessageInternal(${body});
  const last = chat.chat_messages?.[chat.chat_messages.length - 1];
  return { result: Number(r) || 0, at: Number(last?.rtTimestamp) || 0 };
})()`;
}

// → server time (ms) of the sent message; throws with a reason.
async function sendFriendMessage(friendId64, text, deps = {}) {
  const url = await target(deps.fetch);
  if (!url) throw Object.assign(Error(t('порт клиента Steam закрыт')), { code: 'NO_PORT' });
  const accountId = Number(BigInt(String(friendId64)) - STEAM_ID_BASE);
  if (!Number.isSafeInteger(accountId) || accountId <= 0) throw Error(t('Друг не найден'));
  const r = await evaluate(url, sendExpression(accountId, text), deps);
  if (r?.error === 'notready')
    throw Object.assign(Error(t('клиент Steam ещё входит в аккаунт')), { code: 'NOT_READY' });
  if (!r || r.error) throw Error(t('клиент Steam не открыл чат с другом'));
  // The client's send error: 0 none, 1 generic, 2 not friends, 3 no permission in a group, 4 rate limit.
  if (r.result === 2)
    throw Object.assign(Error(t('Steam не разрешил отправку: вы не друзья или игрок ограничил сообщения')), {
      eresult: 15,
    });
  if (r.result === 4)
    throw Object.assign(Error(t('Steam: слишком много сообщений, подождите немного')), { eresult: 84 });
  if (r.result) throw Error(t('клиент Steam не отправил сообщение ({0})', [r.result]));
  return r.at ? r.at * 1000 : Date.now();
}

// ---- the user's status, set in the running client ----
// What the client's own status menu calls: FriendStore.SetUserPersonaState
// (0 offline, 1 online, 3 away, 7 invisible). → the state the client now shows.
const CLIENT_PERSONA = { online: 1, away: 3, invisible: 7, off: 0 };
async function setPersonaState(status, deps = {}) {
  if (!Object.hasOwn(CLIENT_PERSONA, status)) throw Error(t('Неизвестный статус'));
  const url = await target(deps.fetch);
  if (!url) throw Object.assign(Error(t('порт клиента Steam закрыт')), { code: 'NO_PORT' });
  const r = await evaluate(
    url,
    `(() => {
  const fs = window.g_FriendsUIApp?.FriendStore;
  if (!fs?.SetUserPersonaState || !fs.self?.accountid) return { error: 'notready' };
  fs.SetUserPersonaState(${CLIENT_PERSONA[status]}, true);
  return { state: Number(fs.m_eUserPersonaState) };
})()`,
    deps
  );
  if (r?.error === 'notready')
    throw Object.assign(Error(t('клиент Steam ещё входит в аккаунт')), { code: 'NOT_READY' });
  if (!r || r.error) throw Error(t('клиент Steam не сменил статус'));
  return r.state;
}

// ---- what only the client has: private games' achievements, dynamic collections ----
// Only for the account signed in to the client (accountId: its 32-bit id).
async function clientCall(accountId, body, deps = {}) {
  const url = await target(deps.fetch);
  if (!url) throw Object.assign(Error(t('порт клиента Steam закрыт')), { code: 'NO_PORT' });
  const r = await evaluate(
    url,
    `(async () => {
  const self = window.g_FriendsUIApp?.FriendStore?.self?.accountid;
  if (!self) return { error: 'notready' };
  if (self !== ${Number(accountId)}) return { error: 'other' };
  ${body}
})()`,
    deps
  );
  if (r?.error === 'notready')
    throw Object.assign(Error(t('клиент Steam ещё входит в аккаунт')), { code: 'NOT_READY' });
  if (r?.error === 'other')
    throw Object.assign(Error(t('в клиенте Steam открыт другой аккаунт')), { code: 'OTHER_ACCOUNT' });
  if (!r || r.error) throw Error(t('клиент Steam не ответил'));
  return r.value;
}
function myAchievements(steamId64, appId, deps = {}) {
  if (!/^\d{1,10}$/.test(String(appId))) throw Error(t('Некорректная игра'));
  const accountId = Number(BigInt(String(steamId64)) - STEAM_ID_BASE);
  return clientCall(
    accountId,
    `const r = await SteamClient.Apps.GetMyAchievementsForApp(${JSON.stringify(String(appId))});
  return { value: typeof r === 'string' ? JSON.parse(r) : r };`,
    deps
  );
}
// Steam's own download settings, set the way its Settings → Downloads page sets them.
// limit — KB/s, 0 = no limit (download_throttle_rate); ifLimit — only when Steam still has
// this value (the user may have changed it there since).
// pause: true pauses every Steam download, false lets them go on (without the client id,
// its second argument, EnableAllDownloads does nothing). again: Nexus paused already —
// then a download that runs anyway was resumed by the user and is left alone. The mark
// (window.__nexusPaused) is gone after a restart of Steam, and Steam is paused anew.
// Returns { before: the limit found, resumedByUser, wasPaused }.
async function setDownloads({ limit, ifLimit, pause, again = false } = {}, deps = {}) {
  const url = await target(deps.fetch);
  if (!url) throw Object.assign(Error(t('порт клиента Steam закрыт')), { code: 'NO_PORT' });
  const kb = v => Math.max(0, Math.round(Number(v) || 0));
  const enable = on =>
    `SteamClient.Downloads.EnableAllDownloads(${on}, window.downloadsStore?.CurrentViewingRemoteClientID ?? 0);`;
  const r = await evaluate(
    url,
    `(() => {
  const st = window.settingsStore;
  if (!st?.GetClientSetting || !SteamClient?.Downloads) return { error: 'notready' };
  const [cur, set] = st.GetClientSetting('download_throttle_rate');
  const out = { before: Number(cur) || 0, resumedByUser: false, wasPaused: false };
  ${limit === undefined ? '' : `if (cur !== ${kb(limit)}${ifLimit === undefined ? '' : ` && out.before === ${kb(ifLimit)}`}) set(${kb(limit)});`}
  const o = window.downloadsStore?.LocalDownloadOverview;
  // An idle Steam also says «paused»: only a paused queue is the user's own pause.
  const queued = Array.from(window.downloadsStore?.QueuedTransfers || []).length;
  ${
    pause === true
      ? `if (${!!again} && window.__nexusPaused && o && !o.paused && o.update_appid) out.resumedByUser = true;
  else {
    out.wasPaused = !window.__nexusPaused && !!o?.paused && !!(o.update_appid || queued);
    window.__nexusPaused = true;
    ${enable(false)}
  }`
      : pause === false
        ? `delete window.__nexusPaused; ${enable(true)}`
        : ''
  }
  return { value: out };
})()`,
    deps
  );
  if (r?.error === 'notready')
    throw Object.assign(Error(t('клиент Steam ещё входит в аккаунт')), { code: 'NOT_READY' });
  if (!r || r.error) throw Error(t('клиент Steam не ответил'));
  return r.value;
}

// ---- what the client downloads now ----
// Steam hardly rewrites appmanifest_*.acf during a download; its own downloads page
// reads these numbers. Only a look: nothing is changed in the client.
const DOWNLOADS = `(() => {
  const s = window.downloadsStore;
  const o = s?.LocalDownloadOverview;
  if (!o) return null;
  return {
    overview: {
      appid: o.update_appid, state: o.update_state, paused: o.paused, install: o.update_is_install,
      other: !!(o.update_is_workshop || o.update_is_shader || o.update_is_upload),
      speed: o.update_network_bytes_per_second,
      percent: o.overall_percent_complete, eta: o.overall_estimated_time_remaining_sec,
      progress: Array.from(o.progress || []).map(p => ({ done: p?.bytes_in_progress, total: p?.bytes_total })),
    },
    queue: Array.from(s.QueuedTransfers || []).slice(0, 200).map(x => ({
      appid: x?.appid, paused: x?.paused, completed: x?.completed, index: x?.queue_index,
      percent: x?.overall_percent_complete,
      // The kinds of data: 0 the game itself, 1 workshop, 2 shaders.
      game: x?.update_type_info?.[0]?.has_update !== false,
    })),
  };
})()`;
// EAppUpdateProgress, the index in progress[].
const STAGE = { verify: 0, download: 2, staging: 3, verifyStaged: 4, copy: 5, commit: 6 };
// update_state → the state Nexus shows and its stage; other states count as the download.
const UPDATE_STATES = {
  Downloading: ['', STAGE.download],
  Staging: ['installing', STAGE.staging],
  Copying: ['installing', STAGE.copy],
  Committing: ['installing', STAGE.commit],
  Verifying: ['verifying', STAGE.verify],
  Validating: ['verifying', STAGE.verify],
};
const isNumber = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const steamAppId = v => (Number.isInteger(v) && v > 0 && v <= 0xffffffff ? String(v) : '');
// The client's answer → { appId, state, percent, done, total, speed, eta, queue: [{ appId,
// paused }] }, without the numbers it does not know. appId is '' when nothing runs but
// games wait in the queue; null when there is nothing at all.
function parseDownloads(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw.overview || {};
  const known = Object.hasOwn(UPDATE_STATES, o.state) ? UPDATE_STATES[o.state] : null;
  // An idle client also says «paused»: only the app id tells that something is there.
  const active =
    typeof o.state === 'string' && !o.other && (o.paused === true || o.state !== 'None')
      ? steamAppId(o.appid)
      : '';
  const queue = (Array.isArray(raw.queue) ? raw.queue : [])
    .filter(x => x?.game !== false && !x?.completed && steamAppId(x?.appid) && steamAppId(x.appid) !== active)
    .map(x => ({
      appId: steamAppId(x.appid),
      // «Pause» of the running download: Steam forgets it in the overview, and it waits
      // first in the queue without a mark of its own.
      paused: x.paused === true || (!active && o.paused === true && x.index === 0),
      ...(isNumber(x.percent) && x.percent > 0 && x.percent <= 100
        ? { percent: Math.min(99, Math.floor(x.percent)) }
        : {}),
    }));
  if (!active) return queue.length ? { appId: '', state: 'queued', queue } : null;
  const paused = o.paused === true;
  const out = {
    appId: active,
    state: paused ? 'paused' : known?.[0] || (o.install === false ? 'updating' : 'downloading'),
    speed: !paused && isNumber(o.speed) ? Math.round(o.speed) : 0,
    queue,
  };
  const stage = i => {
    const p = Array.isArray(o.progress) ? o.progress[i] : null;
    return isNumber(p?.done) && isNumber(p?.total) && p.total > 0
      ? { done: Math.min(p.done, p.total), total: p.total }
      : null;
  };
  const index = known?.[1] ?? (paused ? STAGE.download : -1);
  const bytes = stage(index);
  if (bytes && (index === STAGE.download || index === STAGE.staging)) Object.assign(out, bytes);
  // 0 may also mean «not counted»: then the bytes of the stage.
  const percent =
    isNumber(o.percent) && o.percent > 0 && o.percent <= 100
      ? o.percent
      : bytes
        ? (bytes.done / bytes.total) * 100
        : null;
  if (percent !== null) out.percent = Math.min(99, Math.floor(percent));
  // The client itself takes 0 and -1 for «unknown».
  if (!paused && isNumber(o.eta) && o.eta > 0) out.eta = Math.round(o.eta);
  return out;
}
// → see parseDownloads; null also when the port is closed or the client does not answer.
async function downloadOverview(deps = {}) {
  try {
    const url = await target(deps.fetch);
    return url ? parseDownloads(await evaluate(url, DOWNLOADS, { timeout: 2000, ...deps })) : null;
  } catch {
    return null;
  }
}
// Pause / resume, by the calls of Steam's own buttons: the running download stops with
// «all downloads», a waiting one by itself. Without the client id Steam ignores them.
async function controlDownload(appId, action, deps = {}) {
  if (!/^\d{1,10}$/.test(String(appId)) || !['pause', 'resume'].includes(action))
    throw Error(t('Неизвестное действие'));
  const url = await target(deps.fetch);
  if (!url) throw Object.assign(Error(t('порт клиента Steam закрыт')), { code: 'NO_PORT' });
  const id = Number(appId);
  const ok = await evaluate(
    url,
    `(() => {
  const d = window.SteamClient?.Downloads;
  if (!d) return false;
  const s = window.downloadsStore;
  const client = s?.CurrentViewingRemoteClientID ?? '0';
  if (${action === 'resume'}) d.ResumeAppUpdate(${id}, client);
  else if (s?.LocalDownloadOverview?.update_appid === ${id}) d.EnableAllDownloads(false, client);
  else d.PauseAppUpdate(${id}, client);
  return true;
})()`,
    deps
  );
  if (ok !== true) throw Error(t('клиент Steam не ответил'));
}
// The user's collections as the client sees them, dynamic ones with their games worked out.
function myCollections(steamId64, deps = {}) {
  const accountId = Number(BigInt(String(steamId64)) - STEAM_ID_BASE);
  return clientCall(
    accountId,
    `const list = window.collectionStore?.userCollections || [];
  return { value: list.filter(c => /^uc-/.test(String(c.id))).map(c => ({
    id: String(c.id), name: String(c.displayName || ''), dynamic: !!c.bIsDynamic,
    apps: (c.allApps || []).map(a => Number(a.appid)).filter(Number.isFinite),
  })) };`,
    deps
  );
}

// ---- new messages, the moment the client has them ----
// The client calls the binding from its own message handlers: the friend's
// messages (OnReceivedNewMessage) and the user's (OnUserChatEcho: sent from
// Nexus or written in Steam). Installed once per client start; a Nexus that
// reconnects defines the binding again.
const BINDING = 'nexusSteamMsg';
const HOOK = `(() => {
  const store = window.g_FriendsUIApp?.ChatStore?.FriendChatStore;
  const self = window.g_FriendsUIApp?.FriendStore?.self?.accountid;
  if (!store?.GetFriendChat || !self) return 'notready';
  const friend = [...(window.g_FriendsUIApp.FriendStore.all_friends_accountids || [])][0];
  const chat = store.m_rgFriendChats?.[0] || (friend ? store.GetFriendChat(friend, true) : null);
  if (!chat) return 'notready';
  const P = Object.getPrototypeOf(chat);
  if (P.__nexusHooked) return 'ok';
  const tell = (c, from, text, at) => {
    try {
      if (typeof window.${BINDING} === 'function' && typeof text === 'string')
        window.${BINDING}(JSON.stringify({ self: c.self?.accountid || self, friend: c.accountid_partner, from, text, at: Number(at) || 0 }));
    } catch {}
  };
  const recv = P.OnReceivedNewMessage;
  P.OnReceivedNewMessage = function (m, ...rest) {
    const r = recv.call(this, m, ...rest);
    if (m && !m.BIsLocalEcho?.() && m.unAccountID != this.self?.accountid) tell(this, 'them', m.strMessage, m.rtTimestamp);
    return r;
  };
  const echo = P.OnUserChatEcho;
  P.OnUserChatEcho = function (at, ordinal, text, ...rest) {
    const r = echo.call(this, at, ordinal, text, ...rest);
    tell(this, 'me', text, at);
    return r;
  };
  P.__nexusHooked = true;
  return 'ok';
})()`;

const STEAM_ID_BASE_N = STEAM_ID_BASE;
function parseEvent(payload) {
  let e;
  try {
    e = JSON.parse(String(payload));
  } catch {
    return null;
  }
  const self = Number(e?.self),
    friend = Number(e?.friend);
  if (!Number.isSafeInteger(self) || self <= 0 || !Number.isSafeInteger(friend) || friend <= 0) return null;
  if (typeof e.text !== 'string' || !e.text || e.text.length > 10000) return null;
  return {
    accountId: String(STEAM_ID_BASE_N + BigInt(self)),
    friendId: String(STEAM_ID_BASE_N + BigInt(friend)),
    from: e.from === 'me' ? 'me' : 'them',
    text: e.text,
    at: Number(e.at) > 0 ? Number(e.at) * 1000 : Date.now(),
  };
}

// One DevTools connection that stays open while the client runs.
class SteamClientEvents {
  constructor({ onMessage, log, fetch: fetchImpl, WebSocketImpl = globalThis.WebSocket } = {}) {
    this.onMessage = onMessage;
    this.log = log;
    this.fetch = fetchImpl;
    this.WebSocketImpl = WebSocketImpl;
    this.ws = null;
    this.connecting = false;
  }
  get connected() {
    return !!this.ws;
  }
  // Called often (every poll): connects when the port is there and nothing is open.
  async ensure() {
    if (this.ws || this.connecting) return this.connected;
    this.connecting = true;
    try {
      const url = await target(this.fetch);
      if (!url) return false;
      await this.open(url);
      return true;
    } catch (e) {
      this.log?.debug?.('chat', `steam client events: ${e.message}`);
      this.close();
      return false;
    } finally {
      this.connecting = false;
    }
  }
  open(url) {
    return new Promise((resolve, reject) => {
      const ws = new this.WebSocketImpl(url);
      let id = 0;
      const pending = new Map();
      const call = (method, params) =>
        new Promise((res, rej) => {
          const n = ++id;
          pending.set(n, { res, rej });
          ws.send(JSON.stringify({ id: n, method, params }));
        });
      const timer = setTimeout(() => (ws.close(), reject(Error(t('клиент Steam не ответил')))), 15000);
      ws.onerror = () => (clearTimeout(timer), reject(Error(t('клиент Steam не ответил'))));
      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
      };
      ws.onmessage = m => {
        let r;
        try {
          r = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (r.id && pending.has(r.id)) {
          const x = pending.get(r.id);
          pending.delete(r.id);
          if (r.error) x.rej(Error(r.error.message || t('ошибка')));
          else x.res(r.result);
        } else if (r.method === 'Runtime.bindingCalled' && r.params?.name === BINDING) {
          const e = parseEvent(r.params.payload);
          if (e) this.onMessage?.(e);
        }
      };
      ws.onopen = async () => {
        try {
          await call('Runtime.addBinding', { name: BINDING });
          const r = await call('Runtime.evaluate', { expression: HOOK, returnByValue: true });
          if (r?.result?.value !== 'ok') throw Error(t('клиент Steam ещё входит в аккаунт'));
          clearTimeout(timer);
          this.ws = ws;
          this.log?.info('chat', 'steam: new messages come from the Steam client');
          resolve();
        } catch (e) {
          clearTimeout(timer);
          ws.close();
          reject(e);
        }
      };
    });
  }
  close() {
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.close();
    } catch {}
  }
}

module.exports = {
  enabled,
  enable,
  target,
  evaluate,
  sendExpression,
  sendFriendMessage,
  setPersonaState,
  myAchievements,
  setDownloads,
  parseDownloads,
  downloadOverview,
  controlDownload,
  myCollections,
  CLIENT_PERSONA,
  parseEvent,
  SteamClientEvents,
  HOOK,
  BINDING,
  FLAG,
  PORT,
};
