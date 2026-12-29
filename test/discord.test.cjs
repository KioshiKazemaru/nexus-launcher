'use strict';
// The running game in Discord: a real local socket plays the Discord app.
const test = require('node:test'),
  assert = require('node:assert/strict');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { DiscordPresence, encode, decode, socketPaths, activityFor, OP } = require('../src/main/discord.cjs');

const ID = '123456789012345678';
const socketFile = () => {
  const name = 'nexus-test-' + crypto.randomBytes(6).toString('hex');
  return process.platform === 'win32' ? '\\\\?\\pipe\\' + name : path.join(os.tmpdir(), name);
};
async function until(check, what) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.fail('timed out: ' + what);
}
// Discord: greets, or refuses the application; keeps what it received.
async function fakeDiscord(file, { refuse = false } = {}) {
  const d = { got: [], sockets: new Set(), connections: 0 };
  d.server = net.createServer(socket => {
    d.connections++;
    d.sockets.add(socket);
    let rest = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('close', () => d.sockets.delete(socket));
    socket.on('data', chunk => {
      const r = decode(Buffer.concat([rest, chunk]));
      rest = r.rest;
      for (const f of r.frames) {
        d.got.push(f);
        if (f.op !== OP.HANDSHAKE) continue;
        if (refuse) socket.write(encode(OP.CLOSE, { code: 4000, message: 'Invalid Client ID' }));
        else {
          // In two pieces: a frame may arrive cut.
          const ready = encode(OP.FRAME, { cmd: 'DISPATCH', evt: 'READY', data: {} });
          socket.write(ready.subarray(0, 11));
          setTimeout(() => socket.write(ready.subarray(11)), 20);
        }
      }
    });
  });
  await new Promise(r => d.server.listen(file, r));
  d.activities = () => d.got.filter(f => f.op === OP.FRAME).map(f => f.data.args.activity);
  d.close = () => {
    for (const s of d.sockets) s.destroy();
    return new Promise(r => d.server.close(r));
  };
  return d;
}
function setup(file, settings = {}) {
  const running = {};
  const ctx = {
    settings: { hidden: [], ...settings },
    log: { info() {}, warn() {}, debug() {} },
    gameEvents: new EventEmitter(),
    running: { snapshot: () => ({ ...running }) },
    library: {
      games: [{ id: 'hades', portrait: 'nexus-art://steam/1/portrait', image: 'https://cdn.example/h.jpg' }],
    },
  };
  const presence = new DiscordPresence(ctx, { id: ID, paths: [file], retryMs: 50 });
  presence.start();
  return {
    ctx,
    presence,
    play(id, name, since) {
      running[id] = { name, provider: 'steam', since };
      ctx.gameEvents.emit('start', { id });
    },
    quit(id) {
      delete running[id];
      ctx.gameEvents.emit('stop', { id });
    },
  };
}

test('a game shows with its name, cover and start; the end of the game takes it away', async () => {
  const file = socketFile();
  const d = await fakeDiscord(file);
  const s = setup(file);
  try {
    s.play('hades', 'Hades', 1000);
    await until(() => d.activities().length === 1, 'the first game');
    assert.deepEqual(d.got[0].data, { v: 1, client_id: ID });
    assert.deepEqual(d.activities()[0], {
      type: 0,
      details: 'Hades',
      status_display_type: 2,
      timestamps: { start: 1000 },
      assets: { large_image: 'https://cdn.example/h.jpg', large_text: 'Hades' },
    });
    assert.equal(d.got[1].data.args.pid, process.pid);
    // The game started last is the one shown; after it, the other one again.
    s.play('dota', 'Dota 2', 2000);
    await until(() => d.activities().length === 2, 'the second game');
    assert.equal(d.activities()[1].details, 'Dota 2');
    s.quit('dota');
    await until(() => d.activities().length === 3, 'back to the first');
    assert.equal(d.activities()[2].details, 'Hades');
    // Discord's ping is answered with the same text.
    for (const x of d.sockets) x.write(encode(OP.PING, { a: 1 }));
    await until(() => d.got.some(f => f.op === OP.PONG && f.data.a === 1), 'pong');
    s.quit('hades');
    await until(() => d.sockets.size === 0, 'disconnected');
  } finally {
    s.presence.stop();
    await d.close();
  }
});

test('hidden games, «Невидимка» and the switched off setting are not shown', async () => {
  const file = socketFile();
  const d = await fakeDiscord(file);
  const s = setup(file, { hidden: ['hades'] });
  try {
    s.play('hades', 'Hades', 1000);
    await new Promise(r => setTimeout(r, 80));
    assert.equal(d.connections, 0);
    s.ctx.settings.hidden = [];
    s.presence.update();
    await until(() => d.activities().length === 1, 'shown again');
    for (const off of [{ showDiscord: false }, { myStatus: 'invisible' }, { hidden: ['hades'] }]) {
      const before = d.activities().length;
      Object.assign(s.ctx.settings, off);
      s.presence.update();
      await until(() => d.sockets.size === 0, 'gone: ' + JSON.stringify(off));
      Object.assign(s.ctx.settings, { showDiscord: true, myStatus: 'online', hidden: [] });
      s.presence.update();
      await until(() => d.activities().length === before + 1, 'back: ' + JSON.stringify(off));
    }
  } finally {
    s.presence.stop();
    await d.close();
  }
});

test('a program from Steam running next to the game is not shown', () => {
  const s = setup(socketFile());
  s.ctx.library.games.push({ id: 'steam:1905180', offers: [{ provider: 'steam', appId: '1905180' }] });
  s.ctx.running.snapshot = () => ({ 'steam:1905180': { name: 'OBS Studio', since: 2 } });
  assert.equal(s.presence.wanted(), null);
  s.ctx.running.snapshot = () => ({
    hades: { name: 'Hades', since: 1 },
    'steam:1905180': { name: 'OBS Studio', since: 2 },
  });
  assert.equal(s.presence.wanted().details, 'Hades');
});

test('Discord started after the game, or restarted, still gets it', async () => {
  const file = socketFile();
  const s = setup(file);
  let d = null;
  try {
    s.play('hades', 'Hades', 1000);
    await new Promise(r => setTimeout(r, 80));
    d = await fakeDiscord(file);
    await until(() => d.activities().length === 1, 'started later');
    for (const x of d.sockets) x.destroy();
    await until(() => d.activities().length === 2, 'after a lost connection');
  } finally {
    s.presence.stop();
    await d?.close();
  }
});

test('an application Discord does not know is not tried again; without an id nothing connects', async () => {
  const file = socketFile();
  const d = await fakeDiscord(file, { refuse: true });
  const s = setup(file);
  const none = new DiscordPresence(s.ctx, { id: '', paths: [file], retryMs: 10 });
  none.start();
  try {
    s.play('hades', 'Hades', 1000);
    await until(() => d.sockets.size === 0 && s.presence.refused, 'refused');
    await new Promise(r => setTimeout(r, 200));
    assert.equal(d.connections, 1);
  } finally {
    s.presence.stop();
    await d.close();
  }
});

test('names fit the limits, private pictures stay here, sockets of every system', () => {
  const a = activityFor({ name: 'N', since: 1 }, { portrait: 'file:///C:/me.png', image: 'nexus-art://x' });
  assert.equal(a.details.length, 2);
  assert.equal(a.assets, undefined);
  assert.equal(activityFor({ name: 'я'.repeat(300), since: 1 }).details.length, 120);
  assert.equal(socketPaths('win32')[0], '\\\\?\\pipe\\discord-ipc-0');
  assert.equal(socketPaths('darwin', { TMPDIR: '/var/t/' })[1], '/var/t/discord-ipc-1');
  assert.ok(
    socketPaths('linux', { XDG_RUNTIME_DIR: '/run/user/1000' }).includes(
      '/run/user/1000/app/com.discordapp.Discord/discord-ipc-0'
    )
  );
  assert.throws(() => decode(Buffer.from([1, 0, 0, 0, 255, 255, 255, 255])), /too large/);
});
