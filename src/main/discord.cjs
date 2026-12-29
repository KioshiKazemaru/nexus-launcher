'use strict';
// «Показывать игру в Discord»: while a game runs, the Discord app on this PC gets its
// name, cover and start time over its local socket (Rich Presence), and friends there
// see «Играет в …». Nexus signs in to nothing and reads nothing from Discord.
//   Frame: op (uint32 LE), length (uint32 LE), JSON.
//   Connected only while a game runs; Discord drops the status with the connection.
//   Never shown: programs from Steam (OBS, Wallpaper Engine), hidden and private games, any game while the status is «Невидимка».

const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { isProgram } = require('./download-rules.cjs');

// The application «Nexus Launcher» from discord.com/developers. The id is public.
// Empty: the setting is not offered and nothing connects.
const APP_ID = '';
const appId = () => {
  const id = process.env.NEXUS_DISCORD_APP_ID || APP_ID;
  return /^\d{17,20}$/.test(id) ? id : '';
};

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };
const RETRY_MS = 30000; // Discord may be started after the game
const READY_MS = 10000; // a socket that never answers is not Discord
const MAX_FRAME = 1024 * 1024;

function encode(op, data) {
  const body = Buffer.from(typeof data === 'string' ? data : JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeUInt32LE(op, 0);
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}
// Whole frames of the buffer and what is left of it.
function decode(buffer) {
  const frames = [];
  let at = 0;
  while (buffer.length - at >= 8) {
    const size = buffer.readUInt32LE(at + 4);
    if (size > MAX_FRAME) throw Error('frame too large');
    if (buffer.length - at < 8 + size) break;
    const text = buffer.toString('utf8', at + 8, at + 8 + size);
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {}
    frames.push({ op: buffer.readUInt32LE(at), text, data });
    at += 8 + size;
  }
  return { frames, rest: buffer.subarray(at) };
}

// Where Discord listens; several copies (Stable, PTB, Canary) take the next numbers.
function socketPaths(platform = process.platform, env = process.env) {
  const numbers = [...Array(10).keys()];
  if (platform === 'win32') return numbers.map(i => `\\\\?\\pipe\\discord-ipc-${i}`);
  const root = env.XDG_RUNTIME_DIR || env.TMPDIR || env.TMP || env.TEMP || '/tmp';
  // Linux: Discord from Flatpak and Snap has a folder of its own.
  const dirs = platform === 'linux' ? ['', 'app/com.discordapp.Discord', 'snap.discord'] : [''];
  return dirs.flatMap(dir => numbers.map(i => path.posix.join(root, dir, `discord-ipc-${i}`)));
}

// Discord takes 2–128 characters.
function label(name) {
  const s = [...String(name || '').trim()].slice(0, 120).join('');
  return s.length < 2 ? s + '​'.repeat(2 - s.length) : s;
}
// A picture Discord can load itself: not the user's own file, not Steam's local cache.
const coverOf = game =>
  [game?.portraitCdn, game?.portrait, game?.image].find(
    url => typeof url === 'string' && /^https:\/\//i.test(url) && url.length <= 256
  ) || '';

function activityFor(running, game) {
  const name = label(running.name);
  const cover = coverOf(game);
  return {
    type: 0,
    details: name,
    status_display_type: 2, // the list of friends shows the game, not «Nexus Launcher»
    timestamps: { start: running.since },
    ...(cover ? { assets: { large_image: cover, large_text: name } } : {}),
  };
}

class DiscordPresence {
  constructor(ctx, { id = appId(), paths = socketPaths(), retryMs = RETRY_MS } = {}) {
    this.ctx = ctx;
    this.id = id;
    this.paths = paths;
    this.retryMs = retryMs;
    this.socket = null;
    this.ready = false;
    this.connecting = false;
    this.refused = false; // Discord does not know the application: no more tries
    this.sent = '';
    this.timer = null;
  }
  start() {
    if (!this.id) return;
    this.ctx.gameEvents?.on('start', () => this.update());
    this.ctx.gameEvents?.on('stop', () => this.update());
  }
  stop() {
    this.stopped = true;
    this.disconnect();
  }
  // The game to show: the one started last.
  wanted() {
    const s = this.ctx.settings;
    if (!this.id || this.stopped || s.showDiscord === false || s.myStatus === 'invisible') return null;
    const hidden = new Set(s.hidden || []);
    const [id, running] =
      Object.entries(this.ctx.running?.snapshot() || {})
        .filter(([id]) => !hidden.has(id) && !this.ctx.privateGames?.is(id) && !isProgram(this.ctx, id))
        .sort((a, b) => b[1].since - a[1].since)[0] || [];
    if (!id) return null;
    return activityFor(
      running,
      (this.ctx.library?.games || []).find(g => g.id === id)
    );
  }
  // After a start or an end of a game and after a change of the settings.
  update() {
    const activity = this.wanted();
    if (!activity) return this.disconnect();
    if (!this.ready) return void this.connect();
    const text = JSON.stringify(activity);
    if (text === this.sent) return;
    this.sent = text;
    this.write(OP.FRAME, {
      cmd: 'SET_ACTIVITY',
      args: { pid: process.pid, activity },
      nonce: crypto.randomUUID(),
    });
  }
  async connect() {
    if (this.connecting || this.socket || this.refused) return;
    clearTimeout(this.timer);
    this.connecting = true;
    let socket = null;
    for (const file of this.paths) {
      socket = await this.open(file);
      if (socket) break;
    }
    this.connecting = false;
    // The game may have ended while the sockets were tried.
    if (!this.wanted()) return socket?.destroy();
    if (!socket) return this.retry();
    this.attach(socket);
  }
  open(file) {
    return new Promise(resolve => {
      const socket = net.connect(file);
      socket.once('connect', () => resolve(socket));
      socket.on('error', () => resolve(null));
    });
  }
  attach(socket) {
    this.socket = socket;
    let rest = Buffer.alloc(0);
    const lost = () => {
      if (this.socket !== socket) return;
      this.disconnect();
      if (this.wanted()) this.retry();
    };
    socket.on('close', lost);
    socket.on('data', chunk => {
      if (this.socket !== socket) return;
      try {
        const r = decode(Buffer.concat([rest, chunk]));
        rest = r.rest;
        for (const frame of r.frames) this.received(frame);
      } catch (e) {
        this.ctx.log.debug?.('discord', e.message);
        socket.destroy();
      }
    });
    this.readyTimer = setTimeout(() => socket.destroy(), READY_MS);
    this.readyTimer.unref?.();
    this.write(OP.HANDSHAKE, { v: 1, client_id: this.id });
  }
  received({ op, text, data }) {
    if (op === OP.PING) return this.write(OP.PONG, text);
    if (op === OP.CLOSE) {
      this.ctx.log.warn('discord', `closed: ${data?.code} ${String(data?.message || '').slice(0, 200)}`);
      if (data?.code === 4000) this.refused = true; // «Invalid Client ID»
      this.socket?.destroy();
      return;
    }
    if (op !== OP.FRAME || !data) return;
    if (data.evt === 'ERROR')
      this.ctx.log.warn('discord', `${data.cmd}: ${String(data.data?.message || '').slice(0, 200)}`);
    else if (data.evt === 'READY') {
      clearTimeout(this.readyTimer);
      this.ready = true;
      this.ctx.log.info('discord', 'connected');
      this.update();
    }
  }
  write(op, data) {
    if (this.socket?.writable) this.socket.write(encode(op, data));
  }
  retry() {
    clearTimeout(this.timer);
    if (this.stopped || this.refused) return;
    this.timer = setTimeout(() => this.update(), this.retryMs);
    this.timer.unref?.();
  }
  disconnect() {
    clearTimeout(this.timer);
    clearTimeout(this.readyTimer);
    const socket = this.socket;
    this.socket = null;
    this.ready = false;
    this.sent = '';
    socket?.destroy();
  }
}

module.exports = { DiscordPresence, encode, decode, socketPaths, activityFor, appId, OP };
