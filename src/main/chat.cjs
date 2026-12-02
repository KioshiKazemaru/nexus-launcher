'use strict';
const { t, mark } = require('../../ui/i18n.js');
// Chat with friends right in Nexus (see ../chat.cjs for the protocols).
//   Steam: history through the Web API; sending and live messages through
//          Steam's chat servers (CM), signed in like the web chat of
//          steamcommunity.com (steam-user with the web chat token). New
//          messages are also found by polling the message sessions.
//   Epic:  one XMPP connection per account for the friends' presence. Epic
//          answers private messages through it with "503 service unavailable"
//          (also to oneself), so Nexus does not offer sending to Epic friends.
// Events for the windows: { type: 'message' | 'unread' | 'presence' | 'chat-state', … }.

const crypto = require('node:crypto');
const EventEmitter = require('node:events');
const { Notification } = require('electron');
const path = require('node:path');
const steamLib = require('../steam-library.cjs');
const c = require('../chat.cjs');
const { JsonFile } = require('./storage.cjs');

const icon = path.join(
  __dirname,
  '../../ui/assets/' + (process.platform === 'win32' ? 'nexus.ico' : 'nexus.png')
);
const POLL_OPEN_MS = 4000;
const POLL_IDLE_MS = 20000;
const TOKEN_MS = 5 * 60000;
const BRIEF_MS = 60000; // a short chat sign-in (mid-game) is kept this long for the next message
// Steam replaces a session that signs in with the same logon id (LogonSessionReplaced):
// with steam-user's default 0, two Nexus processes of one account (an installed one and
// one started from source, or two PCs) knocked each other's chat and friends offline
// every minute. Each process gets its own id, as each Steam client has its own.
const LOGON_ID = crypto.randomInt(1, 0x7fffffff);
const QUEUE_MS = 15000; // how often a waiting message checks whether the game is over
const EPIC_NO_SEND = mark(
  'Epic Games не даёт писать друзьям из сторонних программ: сервер чата Epic отклоняет личные сообщения. Написать можно в Epic Games Launcher или в игре.'
);

// Why Steam refused (steam-user errors carry an EResult).
function steamError(e) {
  const r = Number(e?.eresult);
  if (r === 15) return t('Steam не разрешил отправку: вы не друзья или игрок ограничил сообщения');
  if (r === 84) return t('Steam: слишком много сообщений, подождите немного');
  if (r === 5 || r === 8 || r === 21)
    return t('Steam не принял вход в чат — войдите в Steam заново в «Аккаунтах» главного окна');
  if (r === 17) return t('Аккаунт Steam ограничен: отправка сообщений недоступна');
  return `Steam: ${e?.message || t('ошибка')}${r ? ' (' + r + ')' : ''}`;
}

// Signing in to Steam's chat servers while the Steam client runs makes Steam
// show the account offline in the client, however the sign-in is made: tried
// as steam-user signs in, with "online" set right after it, and exactly like
// steamcommunity.com/chat (ui_mode 3, qos_level 2, "online" not set by the
// user). So with the Steam client open Nexus stays off the chat servers:
// friends' statuses come from the Web API, history and new messages too.
// (Only mid-game, without the client's port, a short sign-in sends a message:
// then the client's status was seen to stay as it was — see sendBriefly.)
const STEAM_CLIENT_OPEN = mark(
  'Клиент Steam запущен — переписка Steam идёт в нём (вход Nexus в чат Steam сбросил бы ваш статус в клиенте)'
);

// Steam's chat servers, signed in like steamcommunity.com/chat.
class SteamCm extends EventEmitter {
  constructor({ webLogon, log, SteamUserImpl, steamClientOpen }) {
    super();
    this.steamClientOpen = steamClientOpen;
    this.webLogon = webLogon;
    this.log = log;
    this.SteamUserImpl = SteamUserImpl;
    this.client = null;
    this.connecting = null;
    this.state = 'offline';
  }
  setState(state, error = '') {
    this.state = state;
    this.emit('state', { state, error });
  }
  connect() {
    if (this.client) return Promise.resolve(this.client);
    if (this.connecting) return this.connecting;
    this.connecting = this.logOn()
      .catch(e => {
        this.setState(e.code === 'STEAM_CLIENT_OPEN' ? 'client' : 'error', e.message);
        throw e;
      })
      .finally(() => (this.connecting = null));
    return this.connecting;
  }
  async logOn() {
    if (
      await Promise.resolve()
        .then(() => this.steamClientOpen?.())
        .catch(() => false)
    )
      throw Object.assign(Error(t(STEAM_CLIENT_OPEN)), { code: 'STEAM_CLIENT_OPEN' });
    this.setState('connecting');
    const { accountName, token, steamId } = await this.webLogon();
    const SteamUser = this.SteamUserImpl || require('steam-user');
    const client = new SteamUser({
      protocol: SteamUser.EConnectionProtocol?.WebSocket,
      autoRelogin: false,
      dataDirectory: null,
      enablePicsCache: false,
    });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error(t('чат Steam не ответил'))), 30000);
      client.once('loggedOn', () => (clearTimeout(timer), resolve()));
      client.once('error', e => (clearTimeout(timer), reject(Error(steamError(e)))));
      client.logOn({ accountName, webLogonToken: token, steamID: steamId, logonID: LOGON_ID });
    });
    const msg = from => m =>
      this.emit('message', {
        friendId: String(m.steamid_friend),
        text: c.steamText(m.message),
        at: +m.server_timestamp || Date.now(),
        from,
      });
    client.chat.on('friendMessage', msg('them'));
    client.chat.on('friendMessageEcho', msg('me'));
    const lost = () => {
      if (this.client !== client) return;
      this.client = null;
      this.setState('offline');
    };
    client.on('disconnected', lost);
    client.on('error', e => {
      this.log?.warn('chat', `steam cm: ${e.message}`);
      lost();
    });
    this.client = client;
    this.log?.info('chat', 'steam cm: signed in (the Steam client is closed)');
    this.setState('online');
    return client;
  }
  async send(friendId, text) {
    const client = await this.connect();
    try {
      const r = await client.chat.sendFriendMessage(friendId, text);
      return +r?.server_timestamp || Date.now();
    } catch (e) {
      throw Object.assign(Error(steamError(e)), { eresult: Number(e?.eresult) || 0 });
    }
  }
  ack(friendId) {
    try {
      this.client?.chat.ackFriendMessage(friendId, new Date());
    } catch {}
  }
  stop() {
    const client = this.client;
    this.client = null;
    try {
      client?.logOff();
    } catch {}
    this.setState('offline');
  }
}

class EpicXmpp extends EventEmitter {
  constructor({ accountId, getToken, log, WebSocketImpl = globalThis.WebSocket }) {
    super();
    this.accountId = accountId;
    this.getToken = getToken;
    this.log = log;
    this.WebSocket = WebSocketImpl;
    this.ws = null;
    this.state = 'offline';
    this.stopped = true;
    this.retry = 0;
    this.seq = 0;
  }
  nextId() {
    return `nx${++this.seq}`;
  }
  setState(s, error = '') {
    if (this.state === s && !error) return;
    this.state = s;
    this.emit('state', { state: s, error });
  }
  start() {
    this.stopped = false;
    if (!this.ws) this.connect().catch(e => this.failed(e));
  }
  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    const ws = this.ws;
    this.ws = null;
    try {
      ws?.send(c.xmpp.close());
      ws?.close();
    } catch {}
    this.setState('offline');
  }
  failed(e) {
    this.log?.warn('chat', `epic xmpp: ${e.message}`);
    this.setState('error', e.message);
    this.ws = null;
    this.scheduleReconnect();
  }
  scheduleReconnect() {
    clearInterval(this.pingTimer);
    if (this.stopped) return;
    const delay = [3000, 10000, 30000, 60000][Math.min(this.retry++, 3)];
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(
      () => !this.stopped && !this.ws && this.connect().catch(e => this.failed(e)),
      delay
    );
  }
  async connect() {
    this.setState('connecting');
    const token = await this.getToken();
    const ws = new this.WebSocket('wss://xmpp-service-prod.ol.epicgames.com', 'xmpp');
    this.ws = ws;
    let authed = false;
    const send = x => ws.readyState === 1 && ws.send(x);
    ws.onopen = () => send(c.xmpp.open());
    ws.onerror = () => {};
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      clearInterval(this.pingTimer);
      this.setState(this.stopped ? 'offline' : 'connecting');
      this.scheduleReconnect();
    };
    ws.onmessage = ({ data }) => {
      const s = c.parseStanza(String(data));
      if (!s) return;
      if (s.name === 'stream:features' && !authed) send(c.xmpp.auth(this.accountId, token));
      else if (s.name === 'success') {
        authed = true;
        send(c.xmpp.open());
      } else if (s.name === 'failure') {
        this.stopped = true; // a bad token does not get better by retrying
        this.setState('error', t('Epic отклонил вход в чат — войдите в аккаунт Epic заново'));
        ws.close();
      } else if (s.name === 'stream:features' && authed)
        send(c.xmpp.bind('bind1', `V2:launcher:WIN::${crypto.randomUUID().replace(/-/g, '').toUpperCase()}`));
      else if (s.name === 'iq' && s.id === 'bind1') {
        if (s.type !== 'result') return this.failed(Error(t('привязка сессии чата не удалась')));
        send(this.presenceStanza());
        this.retry = 0;
        this.setState('online');
        clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => send(c.xmpp.ping(this.nextId())), 60000);
      } else if (s.name === 'iq' && s.ping && s.type === 'get') send(c.xmpp.pong(s.id, s.from));
      else if (s.name === 'message') this.onMessage(s);
      else if (s.name === 'presence') this.onPresence(s);
      else if (s.name === 'close') ws.close();
    };
  }
  onMessage(s) {
    const friendId = c.bareId(s.from);
    if (!c.EPIC_ID.test(friendId)) return; // service messages (parties, …)
    if (s.type === 'error') return this.emit('send-error', { friendId, id: s.id });
    if (s.type !== 'chat' || !s.body) return;
    const text = c.cleanText(s.body);
    if (text) this.emit('message', { friendId, text, at: Date.now() });
  }
  onPresence(s) {
    const friendId = c.bareId(s.from);
    if (!c.EPIC_ID.test(friendId) || friendId === this.accountId) return;
    this.emit('presence', { friendId, ...c.epicPresence(s) });
  }
  // Status for the friends: { status: 'online'|'away'|'invisible', game }.
  presenceStanza() {
    const p = this.presence || {};
    return c.xmpp.presence(p.game ? `${p.game} · Nexus` : 'Nexus', {
      show: p.status === 'away' ? 'away' : '',
      playing: !!p.game,
      invisible: p.status === 'invisible',
    });
  }
  setPresence(p) {
    this.presence = p;
    if (this.state === 'online' && this.ws?.readyState === 1) this.ws.send(this.presenceStanza());
  }
  send(friendId, text) {
    if (this.state !== 'online' || this.ws?.readyState !== 1)
      throw Error(t('Чат Epic ещё подключается — попробуйте через несколько секунд'));
    const id = this.nextId();
    this.ws.send(c.xmpp.message(friendId, text, id));
    return id;
  }
}

class ChatService {
  constructor(ctx, { WebSocketImpl, SteamUserImpl, steamCef } = {}) {
    this.ctx = ctx;
    this.steamCef = steamCef || require('./steam-cef.cjs');
    // New messages straight from a running Steam client (no polling delay).
    this.steamEvents = this.steamCef.SteamClientEvents
      ? new this.steamCef.SteamClientEvents({ onMessage: e => this.onSteamClientMessage(e), log: ctx.log })
      : null;
    this.WebSocketImpl = WebSocketImpl;
    this.SteamUserImpl = SteamUserImpl;
    this.file = new JsonFile(ctx.storage.file('chat-history.json'), 1500);
    this.history = this.loadHistory();
    this.unread = new Map(); // conv → count
    this.viewing = new Set(); // conversations open in the chat window
    this.steamSeen = new Map(); // account id → Map(friend id → last message ms); null until the first poll
    this.tokens = new Map();
    this.epic = new Map(); // account id → EpicXmpp
    this.steamCm = new Map(); // account id → SteamCm
    this.presence = new Map(); // epic friend id → { status, game }
    this.notifications = new Set();
    this.timer = null;
    this.emit = event => ctx.social?.broadcast(event);
  }
  start() {
    this.schedule(1500);
    // The port switch early, so a restart for it is rarely needed (never mid-game);
    // messages left waiting at the last exit go out now or after the game.
    setTimeout(() => {
      this.prepareSteamClient();
      if (this.queued().length) this.scheduleQueue(1000);
    }, 5000).unref?.();
  }
  stop() {
    clearTimeout(this.queueTimer);
    this.queueTimer = null;
    this.brief?.cm.stop();
    this.brief = null;
    clearTimeout(this.timer);
    this.timer = null;
    for (const x of this.epic.values()) x.stop();
    for (const x of this.steamCm.values()) x.stop();
    this.steamEvents?.close();
    this.file.flushSync();
  }
  schedule(ms) {
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () =>
        this.watchSteamClient()
          .catch(() => {})
          .then(() => this.pollSteam())
          .then(() => (this.pollError = ''))
          .catch(e => {
            // Each new reason once in the log; the same one again only in debug.
            if (e.message !== this.pollError) this.ctx.log.warn('chat', `steam poll: ${e.message}`);
            else this.ctx.log.debug?.('chat', `steam poll: ${e.message}`);
            this.pollError = e.message;
          })
          .finally(() => this.schedule(this.ctx.social?.anyOpen() ? POLL_OPEN_MS : POLL_IDLE_MS)),
      ms
    );
    this.timer.unref?.();
  }
  // ---- accounts ------------------------------------------------------------
  account(provider, accountId) {
    const a = this.ctx.accounts.connected(provider).find(x => String(x.id) === String(accountId));
    if (!a) throw Error(t('Аккаунт {0} не подключён', [provider === 'steam' ? 'Steam' : 'Epic Games']));
    return a;
  }
  async steamToken(account, force = false) {
    const t = this.tokens.get(account.id);
    if (!force && t && Date.now() - t.at < TOKEN_MS) return t.token;
    const s = this.ctx.accounts.session(account.key);
    const token = await steamLib.sessionToken((u, o) => s.fetch(u, o), account.id, s);
    this.tokens.set(account.id, { token, at: Date.now() });
    return token;
  }
  async steamApi(account, method, params, post = false) {
    const call = async token => {
      const body = new URLSearchParams({ access_token: token, ...params });
      const url = `https://api.steampowered.com/IFriendMessagesService/${method}/v1/`;
      return this.ctx.publicFetch(post ? url : `${url}?${body}`, {
        method: post ? 'POST' : 'GET',
        ...(post ? { body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' } } : {}),
        signal: AbortSignal.timeout(15000),
      });
    };
    let r = await call(await this.steamToken(account));
    if (r.status === 401 || r.status === 403) r = await call(await this.steamToken(account, true));
    const eresult = Number(r.headers?.get?.('x-eresult') || 1);
    if (!r.ok || eresult !== 1)
      throw Error(
        eresult === 15 || r.status === 403
          ? t('Steam не разрешил действие (нет доступа)')
          : eresult === 84
            ? t('Steam: слишком много сообщений, подождите немного')
            : `Steam: ${r.ok ? t('ошибка') + ' ' + eresult : 'HTTP ' + r.status}`
      );
    return r.json().catch(() => ({}));
  }
  // The web chat token of the Steam sign-in (the community login is renewed
  // through login.steampowered.com when it has expired).
  async steamWebLogon(account) {
    const s = this.ctx.accounts.session(account.key);
    const get = async () => {
      const r = await s.fetch('https://steamcommunity.com/chat/clientjstoken', {
        credentials: 'include',
        signal: AbortSignal.timeout(15000),
      });
      return r.ok ? r.json() : null;
    };
    let j = await get().catch(() => null);
    if (!j?.logged_in) {
      await s
        .fetch(
          'https://login.steampowered.com/jwt/refresh?redir=' +
            encodeURIComponent('https://steamcommunity.com/chat/'),
          { credentials: 'include', signal: AbortSignal.timeout(20000) }
        )
        .catch(() => {});
      j = await get().catch(() => null);
    }
    if (!j?.logged_in || !j.token || String(j.steamid) !== String(account.id))
      throw Error(t('Steam не пустил в чат — войдите в Steam заново в «Аккаунтах» главного окна'));
    return { accountName: j.account_name, token: j.token, steamId: String(j.steamid) };
  }
  steam(account) {
    let x = this.steamCm.get(account.id);
    if (!x) {
      x = new SteamCm({
        webLogon: () => this.steamWebLogon(account),
        log: this.ctx.log,
        SteamUserImpl: this.SteamUserImpl,
        steamClientOpen: () => this.ctx.actions?.processRunning?.('steam.exe'),
      });
      x.on('message', m => this.received('steam', account.id, m.friendId, m.text, m.at, m.from));
      x.on('state', st => {
        if (st.state === 'online' && x.client) this.ctx.presence?.attach(account, x.client);
        this.emit({ type: 'chat-state', provider: 'steam', accountId: account.id, ...st });
      });
      this.steamCm.set(account.id, x);
    }
    return x;
  }
  // Both chats are connected once a social window is opened, then kept for the session.
  connectChats() {
    this.prepareSteamClient();
    for (const account of this.ctx.accounts.connected('steam'))
      this.steam(account)
        .connect()
        .catch(e => e.code !== 'STEAM_CLIENT_OPEN' && this.ctx.log.warn('chat', `steam: ${e.message}`));
    this.connectEpic();
  }
  connectEpic() {
    for (const account of this.ctx.accounts.connected('epic')) {
      if (this.epic.has(account.id)) {
        this.epic.get(account.id).start();
        continue;
      }
      const x = new EpicXmpp({
        accountId: account.id,
        getToken: () => this.ctx.accounts.tokens.accessToken(account.id),
        log: this.ctx.log,
        WebSocketImpl: this.WebSocketImpl,
      });
      x.on('message', m => this.received('epic', account.id, m.friendId, m.text, m.at));
      x.on('presence', p => {
        const old = this.presence.get(p.friendId);
        this.presence.set(p.friendId, { status: p.status, game: p.game });
        this.ctx.presence?.epicFriend(account, p.friendId, old, { status: p.status, game: p.game });
        this.emit({
          type: 'presence',
          provider: 'epic',
          friendId: p.friendId,
          status: p.status,
          game: p.game,
        });
      });
      x.on('state', s => {
        if (s.state === 'online') this.ctx.presence?.epicOnline(account);
        this.emit({ type: 'chat-state', provider: 'epic', accountId: account.id, ...s });
      });
      x.presence = this.ctx.presence?.epicPresence();
      x.on('send-error', () =>
        this.emit({
          type: 'chat-state',
          provider: 'epic',
          accountId: account.id,
          state: 'online',
          error: t('Epic не доставил сообщение'),
        })
      );
      this.epic.set(account.id, x);
      x.start();
    }
  }
  epicStatus(friendId) {
    return this.presence.get(friendId) || null;
  }
  chatState() {
    return Object.fromEntries([...this.epic, ...this.steamCm].map(([id, x]) => [id, x.state]));
  }
  // ---- history, sending, unread -------------------------------------------------
  conv(key) {
    const k = c.parseConvKey(key);
    if (!k) throw Error(t('Некорректный собеседник'));
    return { ...k, key: c.convKey(k.provider, k.accountId, k.friendId) };
  }
  store(key, msgs) {
    this.history[key] = msgs;
    this.saveHistory();
  }
  // The history is encrypted with Windows' protection of the user account
  // (safeStorage, like the saved sign-ins). Without it nothing is written:
  // the conversation then lives only until Nexus is closed.
  canEncrypt() {
    return !!this.ctx.storage.encryptionAvailable?.() && !!this.ctx.storage.safeStorage;
  }
  loadHistory() {
    const raw = this.file.readSync({});
    const ok = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    if (typeof raw?.encrypted === 'string') {
      try {
        return ok(
          JSON.parse(this.ctx.storage.safeStorage.decryptString(Buffer.from(raw.encrypted, 'base64')))
        );
      } catch {
        this.ctx.log.warn('chat', 'history could not be decrypted');
        return {};
      }
    }
    // An older plain-text file is encrypted right away (or removed without encryption).
    const legacy = ok(raw);
    if (Object.keys(legacy).length) queueMicrotask(() => this.saveHistory(true));
    return legacy;
  }
  saveHistory(force = false) {
    if (!this.canEncrypt()) {
      if (force) this.file.schedule(() => '{}');
      return;
    }
    this.file.schedule(() =>
      JSON.stringify({
        encrypted: this.ctx.storage.safeStorage
          .encryptString(JSON.stringify(this.history))
          .toString('base64'),
      })
    );
  }
  async messages(key) {
    const k = this.conv(key);
    let warning = '';
    if (k.provider === 'steam') {
      try {
        const account = this.account('steam', k.accountId);
        const json = await this.steamApi(account, 'GetRecentMessages', {
          steamid1: k.accountId,
          steamid2: k.friendId,
          count: 60,
          rtime32_start_time: 0,
          bbcode_format: true,
        });
        this.store(k.key, c.mergeHistory(this.history[k.key], c.parseSteamMessages(json, k.accountId)));
      } catch (e) {
        warning = t('История Steam не загрузилась: {0}', [e.message]);
      }
    } else {
      this.connectEpic();
      warning = t(EPIC_NO_SEND);
    }
    return {
      messages: this.history[k.key] || [],
      warning,
      readonly: k.provider === 'epic',
      state: k.provider === 'epic' ? this.epic.get(k.accountId)?.state : this.steamCm.get(k.accountId)?.state,
    };
  }
  async send(key, text) {
    const k = this.conv(key);
    const clean = c.cleanText(text);
    if (!clean) throw Error(t('Пустое сообщение'));
    let at = Date.now();
    if (k.provider === 'steam') {
      const account = this.account('steam', k.accountId);
      // steam-user escapes the brackets itself (the text is not BBCode).
      try {
        at = await this.steamSend(account, k.friendId, clean);
      } catch (e) {
        if (e.code !== 'STEAM_IN_GAME' && e.code !== 'NO_RESTART') throw e;
        // Steam cannot take it now — in a game (and even a short chat sign-in failed),
        // or a Flatpak / Snap Steam Nexus cannot restart for its port: the message waits
        // (saved with the history) and goes out by itself once Steam can take it.
        const msg = {
          from: 'me',
          text: clean,
          at,
          pending: true,
          wait: e.code === 'NO_RESTART' ? 'restart' : 'game',
          id: `q${at}${Math.random().toString(36).slice(2, 8)}`,
        };
        this.store(k.key, c.addToHistory(this.history[k.key], msg));
        this.emit({ type: 'message', conv: k.key, message: msg });
        this.ctx.log.info('chat', `steam: a message waits (${msg.wait})`);
        this.scheduleQueue(QUEUE_MS);
        return msg;
      }
    } else throw Error(t(EPIC_NO_SEND));
    const msg = { from: 'me', text: clean, at };
    this.store(k.key, c.addToHistory(this.history[k.key], msg));
    this.emit({ type: 'message', conv: k.key, message: msg });
    return msg;
  }
  // A picture from the chat window (pasted or dropped) into a Steam conversation.
  async sendImage(key, image) {
    const k = this.conv(key);
    if (k.provider !== 'steam') throw Error(t(EPIC_NO_SEND));
    const account = this.account('steam', k.accountId);
    const s = this.ctx.accounts.session(account.key);
    if (!s) throw Error(t('Нет сессии Steam — войдите в аккаунт Steam заново'));
    const [cookie] = await s.cookies.get({ url: 'https://steamcommunity.com', name: 'sessionid' });
    const { url } = await require('../steam-chat-upload.cjs').uploadChatImage({
      sessionFetch: (u, o) => s.fetch(u, o),
      sessionId: cookie?.value,
      friendId: k.friendId,
      image,
      language: require('../../ui/i18n.js').lang?.() === 'en' ? 'english' : 'russian',
    });
    const msg = { from: 'me', text: url, at: Date.now() };
    const seen = this.steamSeen.get(account.id);
    if (seen) seen.set(k.friendId, Math.max(seen.get(k.friendId) || 0, msg.at));
    this.store(k.key, c.addToHistory(this.history[k.key], msg));
    this.emit({ type: 'message', conv: k.key, message: msg });
    this.ctx.log.info('chat', `steam: picture sent (${image.type}, ${image.data.length} bytes)`);
    return msg;
  }
  async steamSend(account, friendId, text) {
    let at;
    try {
      at = await this.steam(account).send(friendId, text);
    } catch (e) {
      if (e.code !== 'STEAM_CLIENT_OPEN') throw e;
      // The Steam client is open: it sends the message itself (see steam-cef.cjs).
      at = await this.sendViaSteamClient(friendId, text, account);
    }
    const seen = this.steamSeen.get(account.id);
    if (seen) seen.set(friendId, Math.max(seen.get(friendId) || 0, at));
    return at;
  }
  // ---- messages waiting for the end of a game ------------------------------------
  queued() {
    const out = [];
    for (const [key, list] of Object.entries(this.history))
      for (const m of list || []) if (m.pending && key.startsWith('steam|')) out.push({ key, m });
    return out.sort((a, b) => a.m.at - b.m.at);
  }
  scheduleQueue(ms) {
    if (this.queueTimer) return;
    this.queueTimer = setTimeout(() => {
      this.queueTimer = null;
      this.flushQueue().catch(e => this.ctx.log.warn('chat', `queue: ${e.message}`));
    }, ms);
    this.queueTimer.unref?.();
  }
  updateMessage(key, id, patch) {
    const list = (this.history[key] || []).map(m => (m.id === id ? { ...m, ...patch } : m));
    const msg = list.find(m => m.id === id);
    if (!msg) return;
    for (const k of Object.keys(msg)) if (msg[k] === undefined) delete msg[k];
    list.sort((a, b) => a.at - b.at);
    this.store(key, list);
    this.emit({ type: 'message-update', conv: key, id, message: msg });
  }
  async flushQueue() {
    if (this.flushing) return;
    const items = this.queued();
    if (!items.length) return;
    this.flushing = true;
    try {
      if ((await this.ctx.actions?.runningSteamApp?.().catch(() => '0')) !== '0')
        return this.scheduleQueue(QUEUE_MS);
      for (const { key, m } of items) {
        const k = c.parseConvKey(key);
        try {
          const account = this.account('steam', k.accountId);
          const at = await this.steamSend(account, k.friendId, m.text);
          this.updateMessage(key, m.id, { pending: undefined, wait: undefined, at });
          this.ctx.log.info('chat', 'steam: a waiting message is sent');
        } catch (e) {
          // A new game started meanwhile, or Steam is still not restarted: the rest waits.
          if (e.code === 'STEAM_IN_GAME' || e.code === 'NO_RESTART') return this.scheduleQueue(QUEUE_MS);
          this.updateMessage(key, m.id, { pending: undefined, wait: undefined, failed: e.message });
        }
      }
    } finally {
      this.flushing = false;
    }
  }
  // A sign-in to Steam's chat servers next to the running client, only to send: kept a
  // minute for the next messages, then signed off. Checked live: during a game the
  // client's status and «в игре» stay as they were, during the sign-in and after it.
  async sendBriefly(account, friendId, text) {
    let b = this.brief;
    if (!b || b.accountId !== account.id) {
      this.brief?.cm.stop();
      const cm = new SteamCm({
        webLogon: () => this.steamWebLogon(account),
        log: this.ctx.log,
        SteamUserImpl: this.SteamUserImpl,
        steamClientOpen: () => false,
      });
      b = this.brief = { cm, accountId: account.id, timer: null };
    }
    clearTimeout(b.timer);
    const done = () => {
      clearTimeout(b.timer);
      b.timer = setTimeout(() => {
        b.cm.stop();
        if (this.brief === b) this.brief = null;
      }, BRIEF_MS);
      b.timer.unref?.();
    };
    try {
      const at = await b.cm.send(friendId, text);
      this.ctx.log.info('chat', 'steam: sent through a short chat sign-in (game running)');
      return at;
    } finally {
      done();
    }
  }
  // A Steam screenshot (steamcommunity.com/sharedfiles/filedetails/?id=…) → its picture.
  async sharedImage(id) {
    if (!/^\d{1,20}$/.test(id)) throw Error(t('Некорректный скриншот'));
    this.sharedImages ||= new Map();
    if (this.sharedImages.has(id)) return this.sharedImages.get(id);
    const r = await this.ctx.publicFetch(
      'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/',
      {
        method: 'POST',
        body: new URLSearchParams({ itemcount: '1', 'publishedfileids[0]': id }),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: AbortSignal.timeout(15000),
      }
    );
    const d = r.ok ? (await r.json().catch(() => ({})))?.response?.publishedfiledetails?.[0] : null;
    const url = [d?.file_url, d?.preview_url].find(u => c.chatImageUrl(u)) || '';
    const out = url ? { url, title: String(d.title || '') } : null;
    if (this.sharedImages.size > 300) this.sharedImages.clear();
    if (r.ok) this.sharedImages.set(id, out);
    return out;
  }
  // A waiting or failed message: sent again (now or after the game) or removed.
  async retry(key, id, drop = false) {
    const k = this.conv(key);
    const m = (this.history[k.key] || []).find(x => x.id === id);
    if (!m) return null;
    if (drop) {
      this.store(
        k.key,
        this.history[k.key].filter(x => x.id !== id)
      );
      this.emit({ type: 'message-update', conv: k.key, id, removed: true });
      return null;
    }
    this.updateMessage(k.key, id, { pending: true, failed: undefined });
    await this.flushQueue();
    return (this.history[k.key] || []).find(x => x.id === id) || null;
  }
  // Through the Steam client's DevTools port; the first time the port is
  // switched on and Steam restarted quietly (only while no game runs).
  async sendViaSteamClient(friendId, text, account) {
    const cef = this.steamCef;
    const wait = ms => new Promise(r => setTimeout(r, ms));
    let restarted = false;
    for (let i = 0; ; i++) {
      try {
        const at = await cef.sendFriendMessage(friendId, text);
        this.ctx.log.info('chat', 'steam: sent through the Steam client');
        return at;
      } catch (e) {
        if (e.code === 'NO_PORT' && !restarted) {
          restarted = true;
          try {
            await this.openSteamPort();
          } catch (err) {
            // Mid-game Steam is not restarted: a short sign-in to the chat servers
            // sends the message (the client keeps its status and the game).
            if (err.code !== 'STEAM_IN_GAME' || !account) throw err;
            return this.sendBriefly(account, friendId, text).catch(x => {
              this.ctx.log.warn('chat', `steam brief send: ${x.message}`);
              throw x.eresult ? x : err;
            });
          }
        } else if ((e.code !== 'NO_PORT' && e.code !== 'NOT_READY') || i >= 60) {
          this.ctx.log.warn('chat', `steam client send: ${e.message}`);
          throw e.eresult ? e : Error(t('Не отправлено: {0}', [e.message]));
        }
        await wait(1500);
      }
    }
  }
  // With the Steam client open, messages go through its DevTools port, and Steam reads
  // the switch only when it starts — mid-game it cannot be restarted. So the switch is
  // set as soon as the user opens the chat (no restart): from the next start of Steam,
  // usually the next game Nexus launches, sending also works during a game.
  prepareSteamClient() {
    if (process.env.NEXUS_TEST === '1' || !this.ctx.accounts.connected('steam').length) return;
    try {
      const dir = this.steamDir();
      if (dir && !this.steamCef.enabled(dir)) {
        this.steamCef.enable(dir);
        this.ctx.log.info('chat', 'steam: the DevTools port switch is set (works from the next Steam start)');
      }
    } catch (e) {
      this.ctx.log.debug?.('chat', e.message);
    }
  }
  // The switch file goes to Steam's own folder (not next to the program: on macOS
  // that is inside Steam.app); without a known folder, next to the program.
  steamDir() {
    const root = this.ctx.actions?.steamRoot?.();
    if (root) return root;
    const exe = this.ctx.actions?.steamExe?.();
    return exe ? path.dirname(exe) : null;
  }
  async openSteamPort() {
    const exe = this.ctx.actions?.steamExe?.();
    const dir = this.steamDir();
    if (dir && !this.steamCef.enabled(dir)) {
      this.steamCef.enable(dir);
      this.ctx.log.info('chat', 'steam: the DevTools port of the Steam client is switched on');
    }
    if ((await this.ctx.actions.runningSteamApp?.().catch(() => '0')) !== '0')
      throw Object.assign(
        Error(
          t(
            'Steam сейчас в игре, а перезапустить его во время игры нельзя: сообщение отправится после выхода из игры.'
          )
        ),
        { code: 'STEAM_IN_GAME' }
      );
    // Flatpak / Snap: Nexus cannot restart that Steam itself.
    // (A short chat sign-in is used only mid-game, where it was checked to keep the status.)
    if (!exe)
      throw Object.assign(
        Error(t('Перезапустите Steam один раз — после этого Nexus отправляет через него')),
        {
          code: 'NO_RESTART',
        }
      );
    // Steam reads the switch at start: a quiet restart (tray only).
    await this.ctx.steamInstall.stopSteam(exe);
    this.ctx.steamInstall.startSteam(exe);
    this.ctx.log.info('chat', 'steam: restarted for the DevTools port');
  }
  // Live messages only with a Steam account in Nexus and the Steam client running.
  async watchSteamClient() {
    if (!this.steamEvents || this.steamEvents.connected) return;
    // The app's own tests never reach the real Steam client of the PC.
    if (process.env.NEXUS_TEST === '1') return;
    if (!this.ctx.accounts.connected('steam').length) return;
    if (!(await this.ctx.actions?.processRunning?.('steam.exe'))) return;
    await this.steamEvents.ensure();
  }
  onSteamClientMessage(e) {
    if (!this.ctx.accounts.connected('steam').some(a => a.id === e.accountId)) return;
    const text = c.steamText(e.text);
    if (!text) return;
    // The poll then sees nothing new in this conversation.
    const seen = this.steamSeen.get(e.accountId);
    if (seen) seen.set(e.friendId, Math.max(seen.get(e.friendId) || 0, e.at));
    this.received('steam', e.accountId, e.friendId, text, e.at, e.from);
  }
  received(provider, accountId, friendId, text, at, from = 'them') {
    const key = c.convKey(provider, accountId, friendId);
    const msg = { from, text, at };
    const before = (this.history[key] || []).length;
    const next = c.addToHistory(this.history[key], msg);
    if (next.length === before) return; // already known
    this.store(key, next);
    this.emit({ type: 'message', conv: key, message: msg });
    if (from === 'them' && !this.viewing.has(key)) {
      this.unread.set(key, (this.unread.get(key) || 0) + 1);
      this.emitUnread();
      this.notify(provider, friendId, key, text);
    } else if (from === 'them' && provider === 'steam') this.markRead(key).catch(() => {});
  }
  setViewing(keys) {
    this.viewing = new Set(
      (Array.isArray(keys) ? keys : []).map(k => c.parseConvKey(k) && k).filter(Boolean)
    );
    for (const k of this.viewing) if (this.unread.has(k)) this.markRead(k).catch(() => {});
  }
  async markRead(key) {
    const k = this.conv(key);
    this.unread.delete(k.key);
    this.emitUnread();
    if (k.provider === 'steam') this.steamCm.get(k.accountId)?.ack(k.friendId);
  }
  unreadMap() {
    return Object.fromEntries(this.unread);
  }
  emitUnread() {
    this.emit({ type: 'unread', unread: this.unreadMap() });
  }
  friendAvatar(provider, friendId) {
    for (const group of this.ctx.friends?.cache?.[provider] || []) {
      const f = group.friends.find(x => x.id === friendId);
      if (f) return f.avatar || '';
    }
    return '';
  }
  friendName(provider, friendId) {
    const data = this.ctx.friends?.cache;
    for (const group of data?.[provider] || []) {
      const f = group.friends.find(x => x.id === friendId);
      if (f) return f.name;
    }
    return provider === 'steam' ? t('Друг в Steam') : t('Друг в Epic Games');
  }
  notify(provider, friendId, key, text) {
    const name = this.friendName(provider, friendId);
    if (this.ctx.social?.chatFocused()) return;
    if (
      this.ctx.popup?.({
        title: name,
        body: text.slice(0, 160),
        avatar: this.friendAvatar(provider, friendId),
        kind: 'message',
        onClick: () => this.ctx.social?.openChat(key),
      })
    )
      return;
    this.ctx.toast?.(`${name}: ${text.slice(0, 120)}`);
    if (!Notification.isSupported?.()) return;
    const n = new Notification({ title: name, body: text.slice(0, 200), icon, silent: false });
    this.notifications.add(n);
    const done = () => this.notifications.delete(n);
    n.on('click', () => {
      done();
      this.ctx.social?.openChat(key);
    });
    n.on('close', done);
    n.on('failed', done);
    n.show();
  }
  // New Steam messages (also ones written in Steam itself) are found through
  // the sessions that changed since the last look.
  async pollSteam() {
    for (const account of this.ctx.accounts.connected('steam')) {
      const json = await this.steamApi(account, 'GetActiveMessageSessions', {
        only_sessions_with_messages: true,
      });
      const sessions = c.parseSteamSessions(json);
      let seen = this.steamSeen.get(account.id);
      if (!seen) {
        // First look: what is already there is history, not news; Steam's unread counts are kept.
        this.steamSeen.set(account.id, new Map(sessions.map(s => [s.friendId, s.last])));
        for (const s of sessions)
          if (s.unread) this.unread.set(c.convKey('steam', account.id, s.friendId), s.unread);
        if (sessions.some(s => s.unread)) this.emitUnread();
        continue;
      }
      for (const s of sessions) {
        const last = seen.get(s.friendId) || 0;
        if (s.last <= last) continue;
        seen.set(s.friendId, s.last);
        const recent = await this.steamApi(account, 'GetRecentMessages', {
          steamid1: account.id,
          steamid2: s.friendId,
          count: 20,
          rtime32_start_time: Math.floor(last / 1000),
          bbcode_format: true,
        });
        for (const m of c.parseSteamMessages(recent, account.id))
          if (m.at > last) this.received('steam', account.id, s.friendId, m.text, m.at, m.from);
      }
    }
  }
}

module.exports = { ChatService, EpicXmpp, SteamCm, steamError };
