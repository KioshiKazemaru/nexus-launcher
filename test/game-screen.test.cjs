'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const EventEmitter = require('node:events');

const made = [];
class FakeWindow extends EventEmitter {
  constructor() {
    super();
    this.clickThrough = false;
    this.webContents = { setWindowOpenHandler() {}, on() {}, send() {}, isLoading: () => false };
    made.push(this);
  }
  setAlwaysOnTop() {}
  setVisibleOnAllWorkspaces() {}
  setIgnoreMouseEvents(on) {
    this.clickThrough = on;
  }
  setBounds() {}
  isDestroyed() {
    return !!this.gone;
  }
  isVisible() {
    return !!this.visible;
  }
  showInactive() {
    this.visible = true;
  }
  hide() {
    this.visible = false;
  }
  loadFile() {
    return Promise.resolve();
  }
  loadURL() {
    return Promise.resolve();
  }
  close() {
    this.gone = true;
    this.emit('closed');
  }
}
const area = { x: 0, y: 0, width: 1920, height: 1080 };
const display = { workArea: area, bounds: area };
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron')
    return {
      BrowserWindow: FakeWindow,
      ipcMain: { handle() {} },
      globalShortcut: {},
      screen: {
        getPrimaryDisplay: () => display,
        getDisplayNearestPoint: () => display,
        getCursorScreenPoint: () => ({ x: 0, y: 0 }),
      },
    };
  return load.call(this, request, ...rest);
};
const { GameScreen } = require('../src/main/game-screen.cjs');
const { Popups } = require('../src/main/popups.cjs');
const { Overlay } = require('../src/main/overlay.cjs');
Module._load = load;

const settle = () => new Promise(r => setImmediate(r));
function setup(answer) {
  made.length = 0;
  const ctx = {
    settings: {},
    gameEvents: new EventEmitter(),
    running: {
      running: { g: { name: 'Game', provider: 'epic', pids: [77], since: 1 } },
      snapshot() {
        return this.running;
      },
    },
  };
  let asked = 0;
  ctx.gameScreen = new GameScreen(ctx, {
    platform: 'win32',
    query: async () => {
      asked++;
      if (answer instanceof Error) throw answer;
      return answer + '\r\n';
    },
  });
  return { ctx, asked: () => asked };
}

test('a game in exclusive full screen gets no window over it; messages wait for its end', async () => {
  const { ctx, asked } = setup('3 77');
  const popups = new Popups(ctx);
  const overlay = new Overlay(ctx);
  assert.equal(popups.show({ title: 'Friend', kind: 'online' }), true, 'no system notification instead');
  popups.show({ title: 'Achievement' });
  popups.show({ title: 'Message', kind: 'message' });
  overlay.event({ kind: 'friend', entry: {} });
  await settle();
  assert.equal(made.length, 0);
  assert.equal(asked(), 1, 'one look for a burst of notices');
  await popups.release();
  assert.equal(made.length, 0, 'the game still owns the screen');
  // The game is over, OBS still runs.
  ctx.gameScreen.query = async () => '5 12';
  await popups.release();
  assert.equal(made.length, 2);
  assert.ok(made.every(w => !w.clickThrough));
  await popups.release();
  assert.equal(made.length, 2, 'once');
  popups.closeAll();
});

test('in a windowed or borderless game notices are shown and let the clicks through', async () => {
  for (const answer of ['2 5', '5 77']) {
    const { ctx } = setup(answer);
    const popups = new Popups(ctx);
    popups.show({ title: 'Friend', kind: 'online' });
    await settle();
    assert.equal(made.length, 1);
    assert.equal(made[0].clickThrough, true, answer);
    new Overlay(ctx).event({ kind: 'friend', entry: {} });
    await settle();
    assert.equal(made[1].isVisible(), true);
    popups.closeAll();
  }
});

test('a popup can be clicked outside the game, without a game, and when Windows does not answer', async () => {
  for (const answer of ['5 12', Error('blocked')]) {
    const { ctx } = setup(answer);
    const popups = new Popups(ctx);
    popups.show({ title: 'Friend', kind: 'online' });
    await settle();
    assert.equal(made.length, 1);
    assert.equal(made[0].clickThrough, false);
    popups.closeAll();
  }
  const { ctx, asked } = setup('3 1');
  ctx.running.running = {};
  const popups = new Popups(ctx);
  popups.show({ title: 'Friend', kind: 'online' });
  assert.equal(made.length, 1);
  assert.equal(asked(), 0);
  popups.closeAll();
});
