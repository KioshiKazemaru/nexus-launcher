'use strict';
// Saves in the game's own folder survive the removal of the game; the Steam account line.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { KeptSaves } = require('../src/main/kept-saves.cjs');
const { Uninstaller } = require('../src/main/uninstall.cjs');
const { clientAccount } = require('../src/main/steam-account.cjs');
const { libraryList, latestAchievements } = require('../src/profile.cjs');

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
function rig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-kept-'));
  const ctx = { settings: {}, log: { info() {}, warn() {} } };
  return {
    dir,
    ctx,
    kept: new KeptSaves(ctx, { root: path.join(dir, 'kept') }),
    game: path.join(dir, 'Game'),
  };
}

test('saves in the game folder are copied before removal and come back after a new install', async () => {
  const { dir, ctx, kept, game } = rig();
  try {
    write(path.join(game, 'game.exe'), 'MZ');
    write(path.join(game, 'Data', 'Saves', 'slot1.dat'), 'level 9');
    write(path.join(game, 'Saved', 'Logs', 'a.log'), 'log');
    write(path.join(game, 'quick.sav'), 'quick');
    assert.equal(await kept.keep('steam:1', game), 2);
    fs.rmSync(game, { recursive: true });
    // Installed again, the game made one of the files anew: that one is not replaced.
    write(path.join(game, 'quick.sav'), 'newer');
    assert.equal(await kept.giveBack('steam:1', game), 1);
    assert.equal(fs.readFileSync(path.join(game, 'Data', 'Saves', 'slot1.dat'), 'utf8'), 'level 9');
    assert.equal(fs.readFileSync(path.join(game, 'quick.sav'), 'utf8'), 'newer');
    assert.equal(await kept.giveBack('steam:1', game), 0, 'once');
    assert.deepEqual(ctx.settings.keptSaves, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the saves could not be copied: the game is not removed', async () => {
  const { dir, game } = rig();
  try {
    const manifest = path.join(dir, 'game.item');
    write(path.join(game, 'Saves', 'a.sav'), 'x');
    write(manifest, '{}');
    const offer = {
      provider: 'epic',
      appId: 'G',
      installed: true,
      installLocation: game,
      manifestFile: manifest,
    };
    const u = new Uninstaller({
      settings: {},
      log: { info() {}, warn() {} },
      hub: { publish() {} },
      toast() {},
      library: { games: [{ id: 'epic:G', name: 'G', offers: [offer] }], scanLocal: async () => {} },
      keptSaves: {
        keep: async () => {
          throw Error('disk full');
        },
      },
    });
    u.closeEpicLauncher = async () => null;
    await u.uninstall('epic:G', 'epic');
    for (let i = 0; i < 200 && u.jobs.size; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(fs.existsSync(path.join(game, 'Saves', 'a.sav')), true);
    assert.equal(fs.existsSync(manifest), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the account of the Steam client: open, closed, still signing in', async () => {
  const { dir } = rig();
  const A = '76561198000000001';
  try {
    write(
      path.join(dir, 'config', 'loginusers.vdf'),
      `"users" { "${A}" { "AccountName" "alice" "PersonaName" "Алиса" } }`
    );
    const reg = values => async (_exe, args) => {
      const name = args.at(-1);
      return { stdout: values[name] ? `    ${name}    REG_SZ    ${values[name]}\r\n` : '' };
    };
    const id = '0x' + (BigInt(A) - 76561197960265728n).toString(16);
    const open = await clientAccount({ running: true, root: dir, run: reg({ ActiveUser: id }) });
    assert.deepEqual(open, { steamId: A, name: 'Алиса', running: true });
    const closed = await clientAccount({ running: false, root: dir, run: reg({ AutoLoginUser: 'Alice' }) });
    assert.equal(closed.steamId, A);
    assert.equal(await clientAccount({ running: true, root: dir, run: reg({ ActiveUser: '0x0' }) }), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('profile of one Steam account: its own games, hours and achievements', () => {
  const A = '76561198000000001';
  const B = '76561198000000002';
  const offer = (ids, by) => ({ provider: 'steam', owned: true, accountIds: ids, playtimeBy: by });
  const games = [
    { id: '1', name: 'One', playtime: 100, lastPlayed: 5, offers: [offer([A, B], { [A]: 100 })] },
    { id: '2', name: 'Two', playtime: 30, lastPlayed: 5, offers: [offer([B], { [B]: 30 })] },
  ];
  const row = x => [x.id, x.minutes];
  assert.deepEqual(libraryList(games, 'played', 'all', A).map(row), [['1', 100]]);
  assert.deepEqual(libraryList(games, 'played', 'all', B).map(row), [['2', 30]]);
  assert.deepEqual(libraryList(games, 'owned', 'all', B).map(row), [
    ['2', 30],
    ['1', 0],
  ]);
  const hit = name => ({ value: { available: true, list: [{ name, unlocked: true, unlockedAt: 1 }] } });
  const cache = [
    [`${A}:1`, hit('a')],
    [`${B}:1`, hit('b')],
  ];
  assert.deepEqual(
    latestAchievements(cache, String, 12, B).map(x => x.name),
    ['b']
  );
});
