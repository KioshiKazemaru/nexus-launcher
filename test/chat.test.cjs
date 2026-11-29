// Chat with Steam and Epic friends: message parsing, the Epic XMPP session
// (with a fake WebSocket) and the chat service (with a fake Steam Web API).
// Run via `npm test`.
const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const c = require('../src/chat.cjs');
const { ChatService, EpicXmpp } = require('../src/main/chat.cjs');

const ME = '76561198000000010',
  FRIEND = '76561198000000020';
const EPIC_ME = 'a'.repeat(32),
  EPIC_FRIEND = 'b'.repeat(32);

test('Steam messages: BBCode becomes text, my messages are told apart, ids convert', () => {
  assert.equal(c.steamText('hi [emoticon]steamhappy[/emoticon]'), 'hi :steamhappy:');
  assert.equal(c.steamText('[url=https://x.test]link[/url] [b]bold[/b]'), 'link (https://x.test) bold');
  assert.equal(c.steamText('a \\[b\\] c'), 'a [b] c');
  assert.equal(c.steamText('[best] [i]x[/i]'), '[best] x');
  assert.equal(c.steamEscape(' [b]not bold[/b] '), '\\[b]not bold\\[/b]');
  assert.equal(c.steamId32(FRIEND), '39734292');
  assert.equal(c.steamId64('39734292'), FRIEND);
  const msgs = c.parseSteamMessages(
    {
      response: {
        messages: [
          { accountid: c.steamId32(FRIEND), timestamp: 200, message: 'second' },
          { accountid: c.steamId32(ME), timestamp: 100, message: 'first' },
          { accountid: 1, timestamp: 0, message: 'broken' },
        ],
      },
    },
    ME
  );
  assert.deepEqual(
    msgs.map(m => [m.from, m.text, m.at]),
    [
      ['me', 'first', 100000],
      ['them', 'second', 200000],
    ]
  );
  assert.deepEqual(
    c.parseSteamSessions({
      response: {
        message_sessions: [{ accountid_friend: 39734292, last_message: 5, unread_message_count: 2 }],
      },
    }),
    [{ friendId: FRIEND, last: 5000, unread: 2 }]
  );
  assert.deepEqual(c.parseSteamMessages({}, ME), []);
});

test('conversation keys only accept real Steam/Epic ids', () => {
  const key = c.convKey('steam', ME, FRIEND);
  assert.deepEqual(c.parseConvKey(key), { provider: 'steam', accountId: ME, friendId: FRIEND });
  assert.ok(c.parseConvKey(c.convKey('epic', EPIC_ME, EPIC_FRIEND)));
  assert.equal(c.parseConvKey('steam|1|2'), null);
  assert.equal(c.parseConvKey(`epic|${EPIC_ME}|../x`), null);
  assert.equal(c.parseConvKey(`custom|${ME}|${FRIEND}`), null);
  assert.equal(c.cleanText('  a\r\nb\u0007 '), 'a\nb');
  assert.equal(c.cleanText('x'.repeat(5000)).length, c.MAX_TEXT);
});

test('XMPP stanzas: messages, presence, pings; text is escaped both ways', () => {
  const m = c.parseStanza(
    `<message from="${EPIC_FRIEND}@prod.ol.epicgames.com/V2:launcher:WIN::X" type="chat" id="1" xmlns="jabber:client"><body>a &lt;b&gt; &amp; &#1087;</body></message>`
  );
  assert.equal(m.name, 'message');
  assert.equal(c.bareId(m.from), EPIC_FRIEND);
  assert.equal(m.body, 'a <b> & п');
  const p = c.parseStanza(
    `<presence from="${EPIC_FRIEND}@prod.ol.epicgames.com/V2:Fortnite:WIN::Y"><status>{"Status":"Battle Royale","bIsPlaying":true}</status></presence>`
  );
  assert.deepEqual(c.epicPresence(p), { status: 'ingame', game: 'Battle Royale' });
  assert.deepEqual(c.epicPresence(c.parseStanza(`<presence from="x" type="unavailable"/>`)), {
    status: 'offline',
    game: '',
  });
  assert.deepEqual(
    c.epicPresence(c.parseStanza('<presence from="x"><show>away</show><status>{}</status></presence>')),
    {
      status: 'away',
      game: '',
    }
  );
  const ping = c.parseStanza(
    '<iq type="get" id="p1" from="prod.ol.epicgames.com"><ping xmlns="urn:xmpp:ping"/></iq>'
  );
  assert.equal(ping.ping, true);
  const out = c.xmpp.message(EPIC_FRIEND, '<script>&"', 'm1');
  assert.match(out, /<body>&lt;script&gt;&amp;&quot;<\/body>/);
  assert.match(out, new RegExp(`to="${EPIC_FRIEND}@prod\\.ol\\.epicgames\\.com"`));
});

test('history keeps one copy of a message seen twice and stays limited', () => {
  let h = [];
  h = c.addToHistory(h, { from: 'me', text: 'hi', at: 1000 });
  h = c.addToHistory(h, { from: 'me', text: 'hi', at: 3000 }); // sent here and polled back
  h = c.addToHistory(h, { from: 'them', text: 'hi', at: 2000 });
  assert.deepEqual(
    h.map(m => m.from),
    ['me', 'them']
  );
  let big = [];
  for (let i = 0; i < 20; i++) big = c.addToHistory(big, { from: 'them', text: 't' + i, at: i * 100000 }, 5);
  assert.deepEqual(
    big.map(m => m.text),
    ['t15', 't16', 't17', 't18', 't19']
  );
});

// A fake Epic XMPP server behind the WebSocket.
class FakeSocket {
  static last = null;
  constructor(url, protocol) {
    this.url = url;
    this.protocol = protocol;
    this.readyState = 1;
    this.sent = [];
    FakeSocket.last = this;
    setImmediate(() => this.onopen?.());
  }
  send(x) {
    this.sent.push(x);
    const reply = r => setImmediate(() => this.onmessage?.({ data: r }));
    if (x.startsWith('<open') && !this.authed)
      reply(
        '<stream:features xmlns:stream="http://etherx.jabber.org/streams"><mechanisms><mechanism>PLAIN</mechanism></mechanisms></stream:features>'
      );
    else if (x.startsWith('<auth')) {
      this.auth = Buffer.from(x.replace(/<[^>]+>/g, ''), 'base64').toString();
      this.authed = this.auth.endsWith('\0good-token');
      reply(
        this.authed
          ? '<success xmlns="urn:ietf:params:xml:ns:xmpp-sasl"/>'
          : '<failure xmlns="urn:ietf:params:xml:ns:xmpp-sasl"><not-authorized/></failure>'
      );
    } else if (x.startsWith('<open'))
      reply('<stream:features><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"/></stream:features>');
    else if (x.includes('<bind')) reply('<iq type="result" id="bind1"><bind><jid>me</jid></bind></iq>');
  }
  close() {
    this.readyState = 3;
    setImmediate(() => this.onclose?.({ code: 1000 }));
  }
  push(x) {
    this.onmessage({ data: x });
  }
}
const until = async (fn, ms = 2000) => {
  for (let t = 0; !fn(); t += 5) {
    if (t > ms) throw Error('timeout');
    await new Promise(r => setTimeout(r, 5));
  }
};

test('Epic chat: signs in with the account token, goes online, receives and sends messages', async () => {
  const x = new EpicXmpp({
    accountId: EPIC_ME,
    getToken: async () => 'good-token',
    WebSocketImpl: FakeSocket,
  });
  const got = [],
    presence = [];
  x.on('message', m => got.push(m));
  x.on('presence', p => presence.push(p));
  x.start();
  await until(() => x.state === 'online');
  const ws = FakeSocket.last;
  assert.equal(ws.url, 'wss://xmpp-service-prod.ol.epicgames.com');
  assert.equal(ws.protocol, 'xmpp');
  assert.equal(ws.auth, `\0${EPIC_ME}\0good-token`);
  assert.ok(
    ws.sent.some(s => s.startsWith('<presence')),
    'initial presence'
  );
  ws.push(`<message from="${EPIC_FRIEND}@prod.ol.epicgames.com/r" type="chat"><body>привет</body></message>`);
  ws.push(
    '<message from="xmpp-admin@prod.ol.epicgames.com" type="normal"><body>{"type":"party"}</body></message>'
  );
  ws.push(
    `<presence from="${EPIC_FRIEND}@prod.ol.epicgames.com/r"><status>{"Status":"Rocket League","bIsPlaying":true}</status></presence>`
  );
  ws.push('<iq type="get" id="srv1" from="prod.ol.epicgames.com"><ping xmlns="urn:xmpp:ping"/></iq>');
  assert.deepEqual(
    got.map(m => [m.friendId, m.text]),
    [[EPIC_FRIEND, 'привет']]
  );
  assert.deepEqual(presence, [{ friendId: EPIC_FRIEND, status: 'ingame', game: 'Rocket League' }]);
  assert.ok(
    ws.sent.some(s => /<iq[^>]*type="result"[^>]*id="srv1"/.test(s)),
    'answers the server ping'
  );
  x.send(EPIC_FRIEND, 'как дела?');
  assert.match(ws.sent.at(-1), /<message[^>]*type="chat"[^>]*><body>как дела\?<\/body><\/message>/);
  x.stop();
  assert.equal(x.state, 'offline');
  assert.throws(() => x.send(EPIC_FRIEND, 'x'), /подключается/);
});

test('Epic chat: a rejected token stops with a clear message instead of retrying', async () => {
  const x = new EpicXmpp({ accountId: EPIC_ME, getToken: async () => 'bad', WebSocketImpl: FakeSocket });
  const states = [];
  x.on('state', s => states.push(s));
  x.start();
  await until(() => states.some(s => s.state === 'error'));
  assert.match(states.find(s => s.state === 'error').error, /войдите в аккаунт Epic заново/);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(x.stopped, true);
  clearTimeout(x.reconnectTimer);
});

// A fake steam-user: records the logon and the sent messages.
const EventEmitter = require('node:events');
class FakeSteamUser extends EventEmitter {
  static EConnectionProtocol = { WebSocket: 2 };
  static last = null;
  static fail = null; // EResult for the next send
  static EMsg = { ClientLogon: 5514, ClientChangeStatus: 716 };
  constructor(options) {
    super();
    this.options = options;
    this.msgs = [];
    this.sent = [];
    this.acked = [];
    FakeSteamUser.last = this;
    const chat = new EventEmitter();
    chat.sendFriendMessage = async (id, text) => {
      if (FakeSteamUser.fail) throw Object.assign(Error('Fail'), { eresult: FakeSteamUser.fail });
      this.sent.push([String(id), text]);
      return { server_timestamp: new Date(1700000000000) };
    };
    chat.ackFriendMessage = id => this.acked.push(String(id));
    this.chat = chat;
  }
  _send(header, body) {
    this.msgs.push([header, body]);
  }
  logOn(details) {
    this.details = details;
    // steam-user's own sign-in message for a web logon token
    this._send(5514, { web_logon_nonce: details.webLogonToken, ui_mode: 4, client_os_type: 4294966596 });
    setImmediate(() =>
      details.webLogonToken === 'web-token'
        ? this.emit('loggedOn', {})
        : this.emit('error', Object.assign(Error('InvalidPassword'), { eresult: 5 }))
    );
  }
  logOff() {
    this.loggedOff = true;
  }
}

function steamChat({ webToken = 'web-token', loggedIn = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-chat-'));
  const events = [],
    toasts = [],
    requests = [],
    sessionRequests = [];
  let sessions = [];
  let recent = [];
  let community = loggedIn;
  const json = (body, status = 200) => ({
    ok: status === 200,
    status,
    headers: { get: () => null },
    json: async () => body,
  });
  const ctx = {
    log: { info() {}, warn() {}, debug() {} },
    storage: {
      file: n => path.join(dir, n),
      encryptionAvailable: () => true,
      // Stand-in for Windows' safeStorage: reversible, but not plain text.
      safeStorage: {
        encryptString: t => Buffer.from(Buffer.from(t).map(b => b ^ 0x5a)),
        decryptString: b => Buffer.from(b.map(x => x ^ 0x5a)).toString(),
      },
    },
    accounts: {
      connected: p => (p === 'steam' ? [{ key: 'steam:0', id: ME, name: 'Me' }] : []),
      session: () => ({
        fetch: async url => {
          sessionRequests.push(url);
          // An expired community login is renewed through login.steampowered.com.
          if (url.startsWith('https://login.steampowered.com/jwt/refresh')) {
            community = true;
            return json({});
          }
          return json(
            community
              ? { logged_in: true, steamid: ME, account_name: 'me_login', token: webToken }
              : { logged_in: false }
          );
        },
      }),
    },
    social: { broadcast: e => events.push(e), anyOpen: () => false, chatFocused: () => false },
    toast: m => toasts.push(m),
    publicFetch: async (url, o = {}) => {
      requests.push({ url, o });
      if (url.includes('GetActiveMessageSessions')) return json({ response: { message_sessions: sessions } });
      if (url.includes('GetRecentMessages')) return json({ response: { messages: recent } });
      return json({}, 404);
    },
  };
  FakeSteamUser.fail = null;
  // Never the real Steam client of this PC.
  const chat = new ChatService(ctx, { SteamUserImpl: FakeSteamUser, steamCef: fakeCef({ port: false }) });
  chat.steamToken = async () => 'tok';
  return {
    chat,
    events,
    toasts,
    requests,
    sessionRequests,
    dir,
    set: o => {
      sessions = o.sessions ?? sessions;
      recent = o.recent ?? recent;
    },
  };
}

test('Steam chat: new messages are found by polling; old ones are history, not news', async () => {
  const t = steamChat();
  const f32 = Number(c.steamId32(FRIEND));
  t.set({ sessions: [{ accountid_friend: f32, last_message: 100, unread_message_count: 1 }] });
  await t.chat.pollSteam(); // first look: baseline + Steam's unread count
  assert.equal(t.toasts.length, 0);
  const key = c.convKey('steam', ME, FRIEND);
  assert.deepEqual(t.chat.unreadMap(), { [key]: 1 });
  t.set({
    sessions: [{ accountid_friend: f32, last_message: 200, unread_message_count: 2 }],
    recent: [
      { accountid: f32, timestamp: 100, message: 'old' },
      { accountid: f32, timestamp: 200, message: 'new one' },
    ],
  });
  await t.chat.pollSteam();
  const recentCall = t.requests.find(r => r.url.includes('GetRecentMessages'));
  assert.match(recentCall.url, /rtime32_start_time=100/);
  assert.match(recentCall.url, /access_token=tok/);
  const msgs = t.events.filter(e => e.type === 'message');
  assert.deepEqual(
    msgs.map(e => [e.conv, e.message.from, e.message.text]),
    [[key, 'them', 'new one']]
  );
  assert.deepEqual(t.chat.unreadMap(), { [key]: 2 });
  assert.match(t.toasts[0], /new one/);
  // Nothing new: nothing fetched again.
  const before = t.requests.length;
  await t.chat.pollSteam();
  assert.equal(t.requests.length, before + 1);
  // Opening the conversation clears the unread mark and acks it in Steam.
  await t.chat.steam({ key: 'steam:0', id: ME }).connect();
  t.chat.setViewing([key]);
  await new Promise(r => setImmediate(r));
  assert.deepEqual(t.chat.unreadMap(), {});
  assert.deepEqual(FakeSteamUser.last.acked, [FRIEND]);
});

test('Steam chat: sends through the chat servers with the web chat token; live messages arrive', async () => {
  const t = steamChat({ loggedIn: false });
  const key = c.convKey('steam', ME, FRIEND);
  const msg = await t.chat.send(key, '  привет [b]  ');
  assert.deepEqual(msg, { from: 'me', text: 'привет [b]', at: 1700000000000 });
  const u = FakeSteamUser.last;
  // Signed in like steamcommunity.com/chat; steam-user writes nothing to disk.
  const { logonID, ...details } = u.details;
  assert.deepEqual(details, { accountName: 'me_login', webLogonToken: 'web-token', steamID: ME });
  assert.ok(Number.isInteger(logonID) && logonID > 0, 'its own logon id: another Nexus is not replaced');
  assert.equal(u.options.dataDirectory, null);
  assert.equal(u.options.protocol, 2);
  assert.ok(
    t.sessionRequests.some(x => x.startsWith('https://login.steampowered.com/jwt/refresh')),
    'renews the community login'
  );
  // steam-user escapes the brackets itself: the plain text is passed.
  assert.deepEqual(u.sent, [[FRIEND, 'привет [b]']]);
  assert.deepEqual(t.events.filter(e => e.type === 'message').at(-1), {
    type: 'message',
    conv: key,
    message: msg,
  });
  assert.deepEqual(t.chat.history[key], [msg]);
  // One connection for the next messages.
  await t.chat.send(key, 'ещё');
  assert.equal(FakeSteamUser.last, u);
  // A live message from the friend, and an echo of one written in Steam itself.
  u.chat.emit('friendMessage', {
    steamid_friend: FRIEND,
    message: 'го [b]в дотку[/b]',
    server_timestamp: new Date(1700000100000),
  });
  u.chat.emit('friendMessageEcho', {
    steamid_friend: FRIEND,
    message: 'щас',
    server_timestamp: new Date(1700000200000),
  });
  assert.deepEqual(
    t.chat.history[key].map(m => [m.from, m.text]),
    [
      ['me', 'привет [b]'],
      ['me', 'ещё'],
      ['them', 'го в дотку'],
      ['me', 'щас'],
    ]
  );
  assert.deepEqual(t.chat.unreadMap(), { [key]: 1 });
  // Errors are explained.
  FakeSteamUser.fail = 84;
  await assert.rejects(t.chat.send(key, 'again'), /слишком много сообщений/);
  FakeSteamUser.fail = 15;
  await assert.rejects(t.chat.send(key, 'again'), /вы не друзья/);
  await assert.rejects(t.chat.send(key, '   '), /Пустое/);
  await assert.rejects(t.chat.send('steam|1|2', 'x'), /Некорректный/);
  // The history is written to disk encrypted, and read back after a restart.
  t.chat.file.flushSync();
  const raw = fs.readFileSync(path.join(t.dir, 'chat-history.json'), 'utf8');
  assert.doesNotMatch(raw, /привет/);
  assert.equal(typeof JSON.parse(raw).encrypted, 'string');
  const again = new ChatService(t.chat.ctx, { SteamUserImpl: FakeSteamUser });
  assert.equal(again.history[key][0].text, 'привет [b]');
  t.chat.stop();
  assert.equal(u.loggedOff, true);
});

test('Steam chat: a rejected sign-in is explained; Epic friends cannot be written to', async () => {
  const t = steamChat({ webToken: 'stale' });
  const key = c.convKey('steam', ME, FRIEND);
  await assert.rejects(t.chat.send(key, 'x'), /войдите в Steam заново/);
  assert.equal(t.chat.history[key], undefined);
  const epicKey = c.convKey('epic', EPIC_ME, EPIC_FRIEND);
  await assert.rejects(t.chat.send(epicKey, 'x'), /не даёт писать друзьям/);
  const r = await t.chat.messages(epicKey);
  assert.equal(r.readonly, true);
  assert.match(r.warning, /Epic Games Launcher или в игре/);
});

test('chat history: an old plain-text file is encrypted; without encryption nothing is kept on disk', async () => {
  const t = steamChat();
  const file = path.join(t.dir, 'chat-history.json');
  const key = c.convKey('steam', ME, FRIEND);
  fs.writeFileSync(file, JSON.stringify({ [key]: [{ from: 'them', text: 'секрет', at: 1 }] }));
  const chat = new ChatService(t.chat.ctx, { SteamUserImpl: FakeSteamUser });
  assert.equal(chat.history[key][0].text, 'секрет');
  await new Promise(r => setImmediate(r));
  chat.file.flushSync();
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /секрет/);
  // No Windows encryption: the old file is emptied, new messages stay in memory only.
  fs.writeFileSync(file, JSON.stringify({ [key]: [{ from: 'them', text: 'секрет', at: 1 }] }));
  const plain = new ChatService(
    { ...t.chat.ctx, storage: { file: n => path.join(t.dir, n) } },
    { SteamUserImpl: FakeSteamUser }
  );
  await new Promise(r => setImmediate(r));
  plain.store(key, [{ from: 'me', text: 'новое', at: 2 }]);
  plain.file.flushSync();
  assert.equal(fs.readFileSync(file, 'utf8'), '{}');
});

function fakeCef({ port = true, fail = null } = {}) {
  const cef = {
    port,
    on: false,
    sent: [],
    enabled: () => cef.on,
    enable: dir => ((cef.on = true), (cef.dir = dir)),
    async sendFriendMessage(id, text) {
      if (!cef.port) throw Object.assign(Error('порт клиента Steam закрыт'), { code: 'NO_PORT' });
      if (fail) throw fail;
      cef.sent.push([id, text]);
      return 1700000000000;
    },
  };
  return cef;
}

test('Steam chat with the Steam client open: Nexus stays off the chat servers; the client sends it through its port', async () => {
  // Any sign-in to the chat servers shows the account offline in a running Steam client.
  const t = steamChat();
  t.chat.ctx.actions = { processRunning: async name => name === 'steam.exe' };
  t.chat.steamCef = fakeCef();
  const key = c.convKey('steam', ME, FRIEND);
  FakeSteamUser.last = null;
  t.chat.connectChats();
  await new Promise(r => setImmediate(r));
  const msg = await t.chat.send(key, ' привет ');
  assert.equal(FakeSteamUser.last, null, 'no sign-in to Steam CM');
  assert.deepEqual(t.chat.steamCef.sent, [[FRIEND, 'привет']]);
  assert.deepEqual(msg, { from: 'me', text: 'привет', at: 1700000000000 });
  assert.equal(t.chat.history[key].at(-1).text, 'привет');
  assert.equal(t.events.filter(e => e.type === 'chat-state').at(-1).state, 'client');
});

test('Steam chat through the client: the port is switched on once, with a quiet Steam restart, never during a game', async () => {
  const t = steamChat();
  const calls = [];
  const cef = fakeCef({ port: false });
  t.chat.steamCef = cef;
  let app = '0';
  t.chat.ctx.actions = {
    processRunning: async name => name === 'steam.exe',
    steamExe: () => path.join('D:', 'steam', 'steam.exe'),
    runningSteamApp: async () => app,
  };
  t.chat.ctx.steamInstall = {
    stopSteam: async exe => calls.push(['stop', exe]),
    startSteam: exe => (calls.push(['start', exe]), (cef.port = true)),
  };
  const key = c.convKey('steam', ME, FRIEND);
  const msg = await t.chat.send(key, 'привет');
  assert.equal(msg.text, 'привет');
  assert.equal(cef.on, true);
  assert.equal(cef.dir, path.join('D:', 'steam'));
  assert.deepEqual(
    calls.map(x => x[0]),
    ['stop', 'start']
  );
  // In a game Steam is not restarted: a short sign-in to the chat servers sends it.
  cef.port = false;
  app = '730';
  calls.length = 0;
  FakeSteamUser.last = null;
  const inGame = await t.chat.send(key, 'ещё');
  assert.equal(calls.length, 0, 'no Steam restart mid-game');
  assert.deepEqual(FakeSteamUser.last.sent, [[FRIEND, 'ещё']]);
  assert.equal(inGame.pending, undefined);
  assert.ok(t.chat.brief, 'the sign-in is kept a minute for the next message');
  t.chat.stop();
  assert.equal(FakeSteamUser.last.loggedOff, true, 'then signed off');
});

test("Steam chat: the port switch goes to Steam's own folder (macOS: not into Steam.app); Flatpak waits for a restart outside a game", async () => {
  const t = steamChat();
  const cef = fakeCef({ port: false });
  t.chat.steamCef = cef;
  const root = path.join('Users', 'me', 'Library', 'Application Support', 'Steam');
  const calls = [];
  t.chat.ctx.actions = {
    processRunning: async () => true,
    steamExe: () => '/Applications/Steam.app/Contents/MacOS/steam_osx',
    steamRoot: () => root,
    runningSteamApp: async () => '0',
  };
  t.chat.ctx.steamInstall = {
    stopSteam: async () => calls.push('stop'),
    startSteam: () => (calls.push('start'), (cef.port = true)),
  };
  const key = c.convKey('steam', ME, FRIEND);
  await t.chat.send(key, 'мак');
  assert.equal(cef.dir, root);
  assert.deepEqual(calls, ['stop', 'start']);
  // Flatpak / Snap: no program Nexus can restart. Outside a game the message waits for
  // the user's own Steam restart (no chat sign-in: checked only mid-game)…
  cef.port = false;
  cef.on = false;
  calls.length = 0;
  t.chat.ctx.actions.steamExe = () => null;
  FakeSteamUser.last = null;
  const flat = await t.chat.send(key, 'флатпак');
  assert.equal(cef.dir, root, 'the switch is still set for the next Steam start');
  assert.deepEqual(calls, []);
  assert.equal(FakeSteamUser.last, null, 'no chat sign-in outside a game');
  assert.equal(flat.pending, true);
  assert.equal(flat.wait, 'restart');
  clearTimeout(t.chat.queueTimer);
  t.chat.queueTimer = null;
  // …and goes out by itself once Steam was restarted with its port.
  cef.port = true;
  await t.chat.flushQueue();
  assert.deepEqual(cef.sent.at(-1), [FRIEND, 'флатпак']);
  const sent = t.chat.history[key].find(m => m.id === flat.id);
  assert.equal(sent.pending, undefined);
  assert.equal(sent.wait, undefined);
  // In a game it is sent at once through a short chat sign-in.
  cef.port = false;
  t.chat.ctx.actions.runningSteamApp = async () => '730';
  const inGame = await t.chat.send(key, 'в игре');
  assert.deepEqual(FakeSteamUser.last.sent, [[FRIEND, 'в игре']]);
  assert.equal(inGame.pending, undefined);
  t.chat.stop();
});

test('Steam chat mid-game: when Steam does not let even a short sign-in, the message waits and goes out after the game', async () => {
  const t = steamChat();
  const cef = fakeCef({ port: false });
  t.chat.steamCef = cef;
  let app = '730';
  t.chat.ctx.actions = {
    processRunning: async name => name === 'steam.exe',
    steamExe: () => path.join('D:', 'steam', 'steam.exe'),
    runningSteamApp: async () => app,
  };
  t.chat.ctx.steamInstall = { stopSteam: async () => {}, startSteam: () => (cef.port = true) };
  t.chat.sendBriefly = async () => {
    throw Error('чат Steam не ответил');
  };
  const key = c.convKey('steam', ME, FRIEND);
  const msg = await t.chat.send(key, 'после игры');
  assert.equal(msg.pending, true, 'no error: the message waits');
  assert.ok(t.chat.history[key].some(m => m.pending && m.text === 'после игры'));
  clearTimeout(t.chat.queueTimer);
  t.chat.queueTimer = null;
  await t.chat.flushQueue();
  assert.equal(cef.sent.length, 0, 'still in the game');
  clearTimeout(t.chat.queueTimer);
  t.chat.queueTimer = null;
  app = '0';
  await t.chat.flushQueue();
  assert.deepEqual(cef.sent, [[FRIEND, 'после игры']]);
  const sent = t.chat.history[key].find(m => m.id === msg.id);
  assert.equal(sent.pending, undefined);
  assert.equal(sent.at, 1700000000000);
  assert.ok(t.events.some(e => e.type === 'message-update' && e.id === msg.id && !e.message.pending));
  // A message can be cancelled while it waits.
  app = '730';
  const again = await t.chat.send(key, 'отмена');
  await t.chat.retry(key, again.id, true);
  assert.ok(!t.chat.history[key].some(m => m.id === again.id));
  t.chat.stop();
});

test('Steam chat: pictures uploaded in the chat and screenshot pages', async () => {
  assert.equal(
    c.steamText(
      '[img src="https://images.steamusercontent.com/ugc/1/ABC/" width="1920" height="1080"][/img]'
    ),
    'https://images.steamusercontent.com/ugc/1/ABC/'
  );
  assert.equal(c.steamText('[img]https://i.imgur.com/a.png[/img]'), 'https://i.imgur.com/a.png');
  // As Steam sends an uploaded picture: the link inside is the same picture.
  const U = 'https://images.steamusercontent.com/ugc/1/ABC/';
  assert.equal(
    c.steamText(
      `[img src=${U} thumbnail_src=${U}?imw=512&&ima=fit srcset="" width=719 height=50][url=${U}]${U}[/url][/img]`
    ),
    U
  );
  assert.equal(c.steamText(`[url=${U}]${U}[/url]`), U);
  assert.equal(c.steamText(`[url=${U}]тут[/url]`), `тут (${U})`);
  // A copy saved with older rules is replaced by Steam's, and doubles are dropped.
  const old = [
    { from: 'them', text: `${U} ${U} (${U})[/img]`, at: 1000, ordinal: 0 },
    { from: 'them', text: `[img src=${U}]${U} (${U})[/img]`, at: 1000, ordinal: 0 },
  ];
  assert.deepEqual(c.mergeHistory(old, [{ from: 'them', text: U, at: 1000, ordinal: 0 }]), [
    { from: 'them', text: U, at: 1000, ordinal: 0 },
  ]);
  // A live copy (no ordinal) of the same second: replaced too; another message of
  // that second stays.
  const live = [
    { from: 'them', text: `[img src=${U}]${U} (${U})[/img]`, at: 2000 },
    { from: 'me', text: 'ок', at: 2000 },
  ];
  assert.deepEqual(
    c.mergeHistory(live, [
      { from: 'them', text: U, at: 2000, ordinal: 0 },
      { from: 'me', text: 'ок', at: 2000, ordinal: 1 },
    ]),
    [
      { from: 'them', text: U, at: 2000, ordinal: 0 },
      { from: 'me', text: 'ок', at: 2000 },
    ]
  );
  assert.equal(c.chatImageUrl('https://images.steamusercontent.com/ugc/1/'), true);
  assert.equal(c.chatImageUrl('https://evil.example/ugc/1.png'), false);
  const t = steamChat();
  const posts = [];
  t.chat.ctx.publicFetch = async (url, o) => {
    posts.push(String(o.body));
    return {
      ok: true,
      json: async () => ({
        response: {
          publishedfiledetails: [
            { file_url: 'https://images.steamusercontent.com/ugc/9/X/', title: 'Скрин' },
          ],
        },
      }),
    };
  };
  assert.deepEqual(await t.chat.sharedImage('123'), {
    url: 'https://images.steamusercontent.com/ugc/9/X/',
    title: 'Скрин',
  });
  await t.chat.sharedImage('123');
  assert.equal(posts.length, 1, 'cached');
  await assert.rejects(t.chat.sharedImage('1 OR 1'));
  t.chat.stop();
});

test('chat window: links in a message become previews and links', () => {
  const { chatParts, chatImageSrc } = require('../ui/chat-media.js');
  assert.deepEqual(chatParts('смотри https://images.steamusercontent.com/ugc/1/A/ ок'), [
    { text: 'смотри ' },
    {
      url: 'https://images.steamusercontent.com/ugc/1/A/',
      image: 'https://images.steamusercontent.com/ugc/1/A/',
    },
    { text: ' ок' },
  ]);
  assert.deepEqual(chatParts('скрин (https://steamcommunity.com/sharedfiles/filedetails/?id=42).'), [
    { text: 'скрин (' },
    { url: 'https://steamcommunity.com/sharedfiles/filedetails/?id=42', shared: '42' },
    { text: ').' },
  ]);
  assert.deepEqual(chatParts('https://example.com/page'), [{ url: 'https://example.com/page' }]);
  // A message saved by 0.15.3/0.15.4: one picture, not six.
  const U = 'https://images.steamusercontent.com/ugc/1/ABC/';
  for (const saved of [
    `${U} ${U} (${U})[/img]`,
    `[img src=${U} thumbnail_src=${U}?imw=5 width=7]${U} (${U})[/img]`,
  ])
    assert.equal(
      chatParts(saved).filter(p => p.image).length <= 2 &&
        chatParts(saved).every(p => p.image || !p.text?.trim()),
      true,
      saved
    );
  assert.equal(chatImageSrc('https://i.imgur.com/x.jpg'), 'https://i.imgur.com/x.jpg');
  assert.equal(chatImageSrc('https://i.imgur.com/gallery/x'), '', 'a page, not a picture');
  assert.equal(chatImageSrc('https://example.com/x.png'), '', 'unknown host: no preview');
  assert.equal(chatImageSrc('http://i.imgur.com/x.png'), '');
  // The chat window may load exactly these hosts.
  const html = fs.readFileSync(path.join(__dirname, '..', 'ui', 'chat.html'), 'utf8');
  for (const h of [
    '*.steamusercontent.com',
    'steamuserimages-a.akamaihd.net',
    'i.imgur.com',
    'cdn.discordapp.com',
  ])
    assert.ok(html.includes('https://' + h), h);
});

test('Steam chat through the client: a refusal of Steam is shown as is', async () => {
  const t = steamChat();
  t.chat.ctx.actions = { processRunning: async name => name === 'steam.exe' };
  t.chat.steamCef = fakeCef({
    fail: Object.assign(Error('Steam не разрешил отправку: вы не друзья'), { eresult: 15 }),
  });
  const key = c.convKey('steam', ME, FRIEND);
  await assert.rejects(t.chat.send(key, 'x'), /не разрешил/);
  t.chat.steamCef = fakeCef({ fail: Error('клиент Steam не открыл чат с другом') });
  await assert.rejects(t.chat.send(key, 'x'), /Не отправлено: клиент Steam не открыл чат/);
  assert.equal(t.chat.history[key], undefined);
});

test('steam-cef: only the local Steam client; the text is a JSON string with BBCode escaped', async () => {
  const cef = require('../src/main/steam-cef.cjs');
  const page = (title, ws, url = 'https://steamloopback.host/index.html') => ({
    title,
    webSocketDebuggerUrl: ws,
    url,
  });
  const fetchList = list => async () => ({ ok: true, json: async () => list });
  assert.equal(
    await cef.target(
      fetchList([
        page('Steam', 'ws://127.0.0.1:8080/devtools/page/A'),
        page('SharedJSContext', 'ws://127.0.0.1:8080/devtools/page/B1'),
      ])
    ),
    'ws://127.0.0.1:8080/devtools/page/B1'
  );
  assert.equal(
    await cef.target(fetchList([page('SharedJSContext', 'ws://evil.example:8080/devtools/page/B')])),
    null
  );
  assert.equal(
    await cef.target(
      fetchList([page('SharedJSContext', 'ws://127.0.0.1:8080/devtools/page/B', 'https://evil.example/')])
    ),
    null
  );
  assert.equal(await cef.target(async () => null), null);
  const expr = cef.sendExpression(39734292, 'a "b" [b]x[/b]\n`${1}`');
  assert.match(expr, /GetFriendChat\(39734292, true\)/);
  assert.ok(expr.includes(JSON.stringify('a "b" \\[b]x\\[/b]\n`${1}`')));
  // A friend id turns into the account id; the client's answer into ms or a reason.
  class FakeWs {
    constructor(url) {
      FakeWs.url = url;
      setImmediate(() => this.onopen());
    }
    send(m) {
      FakeWs.sent = JSON.parse(m);
      setImmediate(() =>
        this.onmessage({ data: JSON.stringify({ id: 1, result: { result: { value: FakeWs.answer } } }) })
      );
    }
    close() {}
  }
  const deps = {
    fetch: fetchList([page('SharedJSContext', 'ws://127.0.0.1:8080/devtools/page/X')]),
    WebSocketImpl: FakeWs,
  };
  FakeWs.answer = { result: 0, at: 1700000000 };
  assert.equal(await cef.sendFriendMessage(FRIEND, 'hi', deps), 1700000000000);
  assert.match(
    FakeWs.sent.params.expression,
    new RegExp('GetFriendChat\\(' + c.steamId32(FRIEND) + ', true\\)')
  );
  FakeWs.answer = { result: 2 };
  await assert.rejects(cef.sendFriendMessage(FRIEND, 'hi', deps), /не друзья/);
  FakeWs.answer = { result: 4 };
  await assert.rejects(cef.sendFriendMessage(FRIEND, 'hi', deps), /слишком много/);
  FakeWs.answer = { error: 'notready' };
  await assert.rejects(cef.sendFriendMessage(FRIEND, 'hi', deps), e => e.code === 'NOT_READY');
  await assert.rejects(
    cef.sendFriendMessage(FRIEND, 'hi', { fetch: async () => null }),
    e => e.code === 'NO_PORT'
  );
});

test('steam-cef events: the client tells Nexus about new messages at once', async () => {
  const cef = require('../src/main/steam-cef.cjs');
  const self32 = Number(c.steamId32(ME)),
    friend32 = Number(c.steamId32(FRIEND));
  assert.deepEqual(
    cef.parseEvent(
      JSON.stringify({ self: self32, friend: friend32, from: 'them', text: 'hi', at: 1700000000 })
    ),
    {
      accountId: ME,
      friendId: FRIEND,
      from: 'them',
      text: 'hi',
      at: 1700000000000,
    }
  );
  assert.equal(cef.parseEvent('{"self":0,"friend":1,"text":"x"}'), null);
  assert.equal(cef.parseEvent('not json'), null);
  assert.equal(cef.parseEvent(JSON.stringify({ self: self32, friend: friend32, text: '' })), null);
  // The connection: binding, hook, then events.
  const got = [];
  class FakeWs {
    constructor(url) {
      FakeWs.last = this;
      this.url = url;
      this.calls = [];
      setImmediate(() => this.onopen());
    }
    send(m) {
      const r = JSON.parse(m);
      this.calls.push(r.method);
      const result = r.method === 'Runtime.evaluate' ? { result: { value: 'ok' } } : {};
      setImmediate(() => this.onmessage({ data: JSON.stringify({ id: r.id, result }) }));
    }
    close() {
      this.onclose?.();
    }
  }
  const ev = new cef.SteamClientEvents({
    onMessage: e => got.push(e),
    fetch: async () => ({
      ok: true,
      json: async () => [
        {
          title: 'SharedJSContext',
          webSocketDebuggerUrl: 'ws://127.0.0.1:8080/devtools/page/Z',
          url: 'https://steamloopback.host/index.html',
        },
      ],
    }),
    WebSocketImpl: FakeWs,
  });
  assert.equal(await ev.ensure(), true);
  assert.deepEqual(FakeWs.last.calls, ['Runtime.addBinding', 'Runtime.evaluate']);
  const payload = JSON.stringify({
    self: self32,
    friend: friend32,
    from: 'them',
    text: 'привет',
    at: 1700000001,
  });
  FakeWs.last.onmessage({
    data: JSON.stringify({ method: 'Runtime.bindingCalled', params: { name: cef.BINDING, payload } }),
  });
  FakeWs.last.onmessage({
    data: JSON.stringify({ method: 'Runtime.bindingCalled', params: { name: 'other', payload } }),
  });
  assert.equal(got.length, 1);
  assert.equal(got[0].text, 'привет');
  // A closed connection is opened again on the next look.
  FakeWs.last.close();
  assert.equal(ev.connected, false);
  assert.equal(await ev.ensure(), true);
});

test('Steam chat: a message from the Steam client arrives without waiting for the poll', async () => {
  const t = steamChat();
  const key = c.convKey('steam', ME, FRIEND);
  await t.chat.pollSteam(); // first look
  t.chat.onSteamClientMessage({
    accountId: ME,
    friendId: FRIEND,
    from: 'them',
    text: 'привет [b]x[/b]',
    at: Date.now(),
  });
  assert.equal(t.chat.history[key].at(-1).text, 'привет x');
  assert.equal(t.chat.unreadMap()[key], 1);
  // Not one of the connected accounts: ignored.
  t.chat.onSteamClientMessage({
    accountId: '76561198000000099',
    friendId: FRIEND,
    from: 'them',
    text: 'x',
    at: Date.now(),
  });
  assert.equal(t.chat.history[key].length, 1);
});

test('steam-cef: the status is set in the running client like its own status menu', async () => {
  const cef = require('../src/main/steam-cef.cjs');
  const fetch = async () => ({
    ok: true,
    json: async () => [
      {
        title: 'SharedJSContext',
        webSocketDebuggerUrl: 'ws://127.0.0.1:8080/devtools/page/S',
        url: 'https://steamloopback.host/index.html',
      },
    ],
  });
  class FakeWs {
    constructor() {
      setImmediate(() => this.onopen());
    }
    send(m) {
      FakeWs.sent = JSON.parse(m).params.expression;
      setImmediate(() =>
        this.onmessage({ data: JSON.stringify({ id: 1, result: { result: { value: FakeWs.answer } } }) })
      );
    }
    close() {}
  }
  FakeWs.answer = { state: 3 };
  assert.equal(await cef.setPersonaState('away', { fetch, WebSocketImpl: FakeWs }), 3);
  assert.match(FakeWs.sent, /SetUserPersonaState\(3, true\)/);
  for (const [s, n] of [
    ['online', 1],
    ['invisible', 7],
    ['off', 0],
  ]) {
    FakeWs.answer = { state: n };
    await cef.setPersonaState(s, { fetch, WebSocketImpl: FakeWs });
    assert.ok(FakeWs.sent.includes(`SetUserPersonaState(${n}, true)`), s);
  }
  await assert.rejects(
    cef.setPersonaState('constructor', { fetch, WebSocketImpl: FakeWs }),
    /Неизвестный статус/
  );
  FakeWs.answer = { error: 'notready' };
  await assert.rejects(
    cef.setPersonaState('away', { fetch, WebSocketImpl: FakeWs }),
    e => e.code === 'NOT_READY'
  );
  await assert.rejects(
    cef.setPersonaState('away', { fetch: async () => null, WebSocketImpl: FakeWs }),
    e => e.code === 'NO_PORT'
  );
});
