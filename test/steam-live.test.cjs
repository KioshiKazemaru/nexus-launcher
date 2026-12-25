// Live download numbers of the running Steam client (its DevTools port). Run via `npm test`.
const test = require('node:test'),
  assert = require('node:assert/strict');
const cef = require('../src/main/steam-cef.cjs');
const { LibraryService } = require('../src/main/library.cjs');

const GB = 1024 ** 3;
const stages = given =>
  Array.from({ length: 7 }, (_, i) => ({ done: given[i]?.[0] || 0, total: given[i]?.[1] || 0 }));
const overview = (patch = {}, queue = []) => ({
  overview: {
    appid: 570,
    state: 'Downloading',
    paused: false,
    install: true,
    other: false,
    speed: 5000000.4,
    percent: 45,
    eta: 120,
    progress: stages({ 2: [4 * GB, 10 * GB], 3: [2 * GB, 20 * GB] }),
    ...patch,
  },
  queue,
});

test('the overview of the Steam client becomes a Nexus progress', () => {
  assert.deepEqual(cef.parseDownloads(overview()), {
    appId: '570',
    state: 'downloading',
    percent: 45,
    done: 4 * GB,
    total: 10 * GB,
    speed: 5000000,
    eta: 120,
    queue: [],
  });
  assert.equal(cef.parseDownloads(overview({ install: false })).state, 'updating');
  const staging = cef.parseDownloads(overview({ state: 'Staging', percent: 100, speed: 0, eta: 0 }));
  assert.deepEqual(staging, {
    appId: '570',
    state: 'installing',
    percent: 99,
    done: 2 * GB,
    total: 20 * GB,
    speed: 0,
    queue: [],
  });
  const paused = cef.parseDownloads(overview({ paused: true, state: 'None' }));
  assert.equal(paused.state, 'paused');
  assert.equal(paused.speed, 0);
  assert.equal(paused.eta, undefined);
  assert.equal(paused.done, 4 * GB);
  assert.equal(cef.parseDownloads(overview({ state: 'Validating' })).state, 'verifying');
  // Not counted yet: neither a false «0%» nor bytes of another stage.
  const preparing = cef.parseDownloads(overview({ state: 'Preallocating', percent: 0 }));
  assert.equal(preparing.state, 'downloading');
  assert.equal('percent' in preparing || 'done' in preparing, false);
  // No overall percent: the bytes of the download.
  assert.equal(cef.parseDownloads(overview({ percent: 0 })).percent, 40);
});

test('an idle client, workshop, shaders and broken answers give nothing', () => {
  const idle = { appid: 0, state: 'None', paused: true, percent: 0, eta: -1 };
  assert.equal(cef.parseDownloads(overview(idle)), null);
  assert.equal(cef.parseDownloads(overview({ state: 'None' })), null, 'just finished');
  assert.equal(cef.parseDownloads(overview({ other: true })), null);
  for (const bad of [null, undefined, 'x', 5, [], {}, { overview: null, queue: 'x' }])
    assert.equal(cef.parseDownloads(bad), null);
  for (const appid of ['570', -1, 1.5, NaN, {}, 2 ** 40])
    assert.equal(cef.parseDownloads(overview({ appid })), null);
  assert.deepEqual(
    cef.parseDownloads(
      overview({ percent: '45', speed: 'fast', eta: NaN, progress: [null, 1, { done: 'x' }] })
    ),
    { appId: '570', state: 'downloading', speed: 0, queue: [] }
  );
  const queue = [
    { appid: 570, game: true },
    { appid: 620, paused: true, game: true },
    { appid: 730, paused: false, game: false },
    { appid: 'x', game: true },
    null,
  ];
  assert.deepEqual(cef.parseDownloads(overview({}, queue)).queue, [{ appId: '620', paused: true }]);
  assert.deepEqual(cef.parseDownloads(overview(idle, [queue[1]])), {
    appId: '',
    state: 'queued',
    queue: [{ appId: '620', paused: true }],
  });
  // Paused in Steam or by Nexus: the client names no game, it waits first in the queue.
  const stopped = [
    { appid: 570, paused: false, index: 0, percent: 71.4, game: true },
    { appid: 620, paused: false, index: 1, game: true },
  ];
  const live = cef.parseDownloads(overview(idle, stopped));
  assert.deepEqual(live.queue, [
    { appId: '570', paused: true, percent: 71 },
    { appId: '620', paused: false },
  ]);
  const map = LibraryService.progressMap(localOf([offer(100)]), {}, 0, live)['steam:570'];
  assert.deepEqual([map.state, map.percent, map.control], ['paused', 71, true]);
});

test('downloadOverview: reads the open port; a closed port or an error is null', async () => {
  class Socket {
    constructor() {
      setImmediate(() => this.onopen());
    }
    send(text) {
      // Runs the expression as the client would.
      const window = {
        downloadsStore: {
          LocalDownloadOverview: {
            update_appid: 570,
            update_state: 'Downloading',
            update_is_install: true,
            overall_percent_complete: 12,
            update_network_bytes_per_second: 7,
            progress: [{}, {}, { bytes_in_progress: 1, bytes_total: 8 }],
          },
          QueuedTransfers: new Set([{ appid: 620, update_type_info: [{ has_update: true }] }]),
        },
      };
      const value = new Function('window', `return ${JSON.parse(text).params.expression}`)(window);
      this.onmessage({ data: JSON.stringify({ id: 1, result: { result: { value } } }) });
    }
    close() {}
  }
  const page = {
    title: 'SharedJSContext',
    url: 'https://steamloopback.host/index.html',
    webSocketDebuggerUrl: 'ws://127.0.0.1:8080/devtools/page/AB',
  };
  const fetch = async () => ({ ok: true, json: async () => [page] });
  assert.deepEqual(await cef.downloadOverview({ fetch, WebSocketImpl: Socket }), {
    appId: '570',
    state: 'downloading',
    percent: 12,
    done: 1,
    total: 8,
    speed: 7,
    queue: [{ appId: '620', paused: false }],
  });
  assert.equal(await cef.downloadOverview({ fetch: async () => Promise.reject(Error('closed')) }), null);
  class Broken {
    constructor() {
      setImmediate(() => this.onerror());
    }
  }
  assert.equal(await cef.downloadOverview({ fetch, WebSocketImpl: Broken }), null);
});

const offer = (done, more = {}) => ({
  provider: 'steam',
  appId: '570',
  name: 'Dota 2',
  installed: false,
  progress: { state: 'downloading', percent: Math.floor(done / 10), done, total: 1000 },
  ...more,
});
const finished = offer(0, { installed: true, progress: undefined });
const liveNow = (patch = {}) => ({ ...cef.parseDownloads(overview()), ...patch });
const localOf = offers => ({ offers, errors: [], steamRoots: ['C:/Steam'], steamLibraries: [] });

// A library whose folders and Steam client are what the test says.
function library(offers, live) {
  const lib = Object.create(LibraryService.prototype);
  const seen = { rebuilt: 0, published: 0, asked: 0, prepared: 0, notes: [], delays: [] };
  Object.assign(lib, {
    seen,
    ctx: {
      settings: {},
      log: { warn() {}, debug() {} },
      hub: { publish: () => seen.published++ },
      chat: { prepareSteamClient: () => seen.prepared++ },
      store: { notify: title => seen.notes.push(title) },
    },
    offers,
    live,
    local: localOf(offers),
    progress: {},
    offerToGame: new Map([['steam:570', 'dota-2']]),
    readLocal: async () => localOf(lib.offers),
    readSteamLocalMeta: async () => {},
    rebuild: () => seen.rebuilt++,
    classify() {},
    watchClientFolders() {},
    steamCef: { downloadOverview: async () => (seen.asked++, lib.live) },
  });
  lib.localSignature = LibraryService.signature(lib.local);
  return lib;
}
const stop = lib => {
  clearTimeout(lib.progressTimer);
  lib.progressTimer = null;
};

test('live numbers win over the manifest; a change of them does not rebuild the library', async () => {
  const lib = library([offer(0)], liveNow());
  await lib.pollProgress();
  let p = lib.progressByGame()['dota-2'];
  assert.deepEqual(
    [p.state, p.percent, p.speed, p.eta, p.title],
    ['downloading', 45, 5000000, 120, 'Dota 2']
  );
  lib.live = liveNow({ percent: 46, done: 5 * GB, speed: 0, eta: undefined });
  await lib.pollProgress();
  p = lib.progressByGame()['dota-2'];
  assert.deepEqual([p.percent, p.speed, p.eta], [46, 0, undefined], 'no own speed next to the live one');
  assert.equal(lib.seen.published, 2);
  assert.equal(lib.seen.rebuilt, 0);
  assert.equal(lib.seen.prepared, 0);
  stop(lib);
});

test('a download Steam started itself: shown without a manifest, polling goes on', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lib = library([], liveNow());
  lib.progressUntil = Date.now() - 1; // the 2 minutes after a change of the folder are over
  await lib.pollProgress();
  assert.equal(lib.progressByGame()['dota-2'].percent, 45);
  assert.equal(lib.seen.rebuilt, 0);
  assert.ok(lib.progressTimer, 'still polling');
  t.mock.timers.tick(2000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(lib.seen.asked, 2, 'every 2 seconds with live data');
  // A manifest without progress yet is the same game.
  const map = LibraryService.progressMap(localOf([finished]), {}, 0, liveNow({ state: 'updating' }));
  assert.deepEqual(Object.keys(map), ['steam:570']);
  assert.equal(map['steam:570'].state, 'updating');
  stop(lib);
  // Steam went idle and nothing is left: no more polling.
  lib.live = null;
  await lib.pollProgress();
  assert.deepEqual(lib.progress, {});
  assert.equal(lib.progressTimer, null);
});

test('the end of a download: the manifest rules again, one notification', async () => {
  // The manifest and Steam change together.
  const a = library([offer(0)], liveNow());
  await a.pollProgress();
  a.live = null;
  a.offers = [finished];
  await a.pollProgress();
  assert.deepEqual(a.progress, {});
  assert.equal(a.seen.rebuilt, 1);
  assert.deepEqual(a.seen.notes, ['«Dota 2» установлена']);
  stop(a);
  // The manifest says «installed» while Steam still commits.
  const b = library([offer(0)], liveNow());
  await b.pollProgress();
  b.offers = [finished];
  await b.pollProgress();
  assert.equal(b.seen.notes.length, 0);
  b.live = null;
  await b.pollProgress();
  await b.pollProgress();
  assert.deepEqual(b.progress, {});
  assert.equal(b.seen.notes.length, 1);
  stop(b);
  // An update of an installed game is not an installation.
  const c = library([finished], liveNow({ state: 'updating' }));
  await c.pollProgress();
  c.live = null;
  await c.pollProgress();
  assert.equal(c.seen.notes.length, 0);
  stop(c);
});

test('without the port: no false «0%», the switch is set once', async () => {
  const lib = library([offer(0)], null);
  await lib.pollProgress();
  await lib.pollProgress();
  const p = lib.progress['steam:570'];
  assert.equal(p.state, 'downloading');
  assert.equal('percent' in p, false);
  assert.equal(lib.seen.prepared, 1);
  stop(lib);

  const map = (done, old, now, live) => LibraryService.progressMap(localOf([offer(done)]), old, now, live);
  // Steam wrote the manifest: its number is right at that moment, not after it.
  const first = map(100, {}, 0);
  assert.equal(first['steam:570'].percent, 10);
  const same = map(100, first, 5000);
  assert.equal(same['steam:570'].percent, undefined);
  const later = map(100, same, 50000);
  const moved = map(600, later, 100000);
  assert.equal(moved['steam:570'].percent, 60);
  assert.equal(moved['steam:570'].speed, 5, 'over the whole time since the last write');
  // The live numbers went away: the old manifest is not shown instead of them.
  const lost = map(100, map(100, {}, 0, liveNow()), 2000);
  assert.equal(lost['steam:570'].percent, undefined);
  assert.equal(lost['steam:570'].speed, undefined);
  // A paused download does not move: its number is right.
  const paused = { ...offer(100), progress: { state: 'paused', percent: 10, done: 100, total: 1000 } };
  const still = LibraryService.progressMap(localOf([paused]), {}, 0);
  assert.equal(LibraryService.progressMap(localOf([paused]), still, 5000)['steam:570'].percent, 10);
});

test('a game waiting in the queue of Steam is «queued», not «downloading»', () => {
  const live = liveNow({ appId: '620', queue: [{ appId: '570', paused: false }] });
  const map = LibraryService.progressMap(localOf([offer(100)]), {}, 0, live);
  assert.equal(map['steam:570'].state, 'queued');
  assert.equal(map['steam:620'].state, 'downloading');
});

test('Steam is asked only when something downloads, and never in tests', async () => {
  const quiet = library([finished], liveNow());
  await quiet.scanLocal();
  assert.equal(quiet.seen.asked, 0);
  const busy = library([offer(0)], liveNow());
  await busy.scanLocal();
  assert.equal(busy.seen.asked, 1);
  assert.equal(busy.progress['steam:570'].percent, 45);
  stop(busy);

  const saved = { env: process.env.NEXUS_TEST, fn: cef.downloadOverview };
  process.env.NEXUS_TEST = '1';
  cef.downloadOverview = () => assert.fail('asked');
  try {
    delete busy.steamCef;
    assert.equal(await busy.readSteamLive(), null);
  } finally {
    cef.downloadOverview = saved.fn;
    if (saved.env === undefined) delete process.env.NEXUS_TEST;
    else process.env.NEXUS_TEST = saved.env;
  }
});

test('«Пауза» and «Продолжить» go to the running Steam client', async () => {
  const lib = library([offer(100)], liveNow());
  const asked = [];
  lib.steamCef.controlDownload = async (...a) => asked.push(a);
  lib.offerToGame = new Map([['steam:570', 'dota']]);
  await lib.scanLocal();
  assert.equal(lib.progress['steam:570'].control, true);
  await lib.steamDownload('dota', 'pause');
  await lib.steamDownload('steam:570', 'resume');
  assert.deepEqual(asked, [
    ['570', 'pause'],
    ['570', 'resume'],
  ]);
  await assert.rejects(lib.steamDownload('steam:1', 'pause'), /закончилась/);
  stop(lib);
  // Without the port there is nothing to press here: the button leads to Steam.
  assert.equal(LibraryService.progressMap(localOf([offer(100)]), {}, 0)['steam:570'].control, undefined);
  await assert.rejects(cef.controlDownload('570;alert(1)', 'pause'), /действие/);
  await assert.rejects(cef.controlDownload('570', 'delete'), /действие/);
});

test('pause and resume name the client: Steam ignores them without its id', async () => {
  const calls = [];
  const note =
    name =>
    (...a) =>
      calls.push([name, ...a]);
  const window = {
    SteamClient: {
      Downloads: {
        EnableAllDownloads: note('all'),
        PauseAppUpdate: note('pause'),
        ResumeAppUpdate: note('resume'),
      },
    },
    downloadsStore: { CurrentViewingRemoteClientID: '0', LocalDownloadOverview: { update_appid: 570 } },
  };
  class Socket {
    constructor() {
      setImmediate(() => this.onopen());
    }
    send(text) {
      const value = new Function('window', `return ${JSON.parse(text).params.expression}`)(window);
      this.onmessage({ data: JSON.stringify({ id: 1, result: { result: { value } } }) });
    }
    close() {}
  }
  const page = {
    title: 'SharedJSContext',
    url: 'https://steamloopback.host/index.html',
    webSocketDebuggerUrl: 'ws://127.0.0.1:8080/devtools/page/AB',
  };
  const deps = { fetch: async () => ({ ok: true, json: async () => [page] }), WebSocketImpl: Socket };
  await cef.controlDownload('570', 'pause', deps);
  await cef.controlDownload('620', 'pause', deps);
  await cef.controlDownload('570', 'resume', deps);
  assert.deepEqual(calls, [
    ['all', false, '0'],
    ['pause', 620, '0'],
    ['resume', 570, '0'],
  ]);
});
