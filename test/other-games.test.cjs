'use strict';
// «Другие игры»: games in a folder of games, outside Steam and Epic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findOtherGames, mainExe, folderTitle, parseReg, NOT_GAME } = require('../src/other-games.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-other-'));
const write = (file, size = 10) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(size));
};

test(
  'the main .exe of a game folder is the biggest one that is not a helper',
  { skip: process.platform !== 'win32' && 'Windows only (Windows paths)' },
  async () => {
    const dir = tmp();
    write(path.join(dir, 'Game', 'unins000.exe'), 5000);
    write(path.join(dir, 'Game', 'UnityCrashHandler64.exe'), 9000);
    write(path.join(dir, 'Game', '_CommonRedist', 'vcredist_x64.exe'), 99999);
    write(path.join(dir, 'Game', 'bin', 'x64', 'game.exe'), 4000);
    assert.equal(await mainExe(path.join(dir, 'Game')), path.join(dir, 'Game', 'bin', 'x64', 'game.exe'));
    write(path.join(dir, 'Empty', 'readme.txt'));
    assert.equal(await mainExe(path.join(dir, 'Empty')), '');
  }
);

test('names and registry text', () => {
  assert.equal(folderTitle('D:\\Games\\The_Witcher_3'), 'The Witcher 3');
  const reg = parseReg(
    'HKEY_LOCAL_MACHINE\\SOFTWARE\\GOG.com\\Games\\1207664643\r\n    gameName    REG_SZ    Witcher 3\r\n    path    REG_SZ    D:\\GOG\\Witcher 3\r\n'
  );
  assert.equal(reg[0].values.gamename, 'Witcher 3');
  assert.equal(reg[0].values.path, 'D:\\GOG\\Witcher 3');
  assert.ok(NOT_GAME.test('Microsoft Visual C++ 2015 Redistributable'));
  assert.ok(NOT_GAME.test('Steam'));
  assert.ok(!NOT_GAME.test('Cyberpunk 2077'));
});

test(
  'a folder of games: every subfolder is a game; known and turned-down ones are left out',
  { skip: process.platform !== 'win32' && 'Windows only' },
  async () => {
    const root = tmp();
    write(path.join(root, 'Vitagi', 'Vitagi.exe'), 3000);
    write(path.join(root, 'Old Game', 'bin', 'old.exe'), 3000);
    write(path.join(root, 'Manual', 'manual.exe'), 3000);
    write(path.join(root, 'SteamLike', 'steamapps', 'common', 'X', 'x.exe'), 3000);
    write(path.join(root, 'NoExe', 'data.pak'), 3000);
    const list = await findOtherGames({
      folders: [root],
      known: { exes: [path.join(root, 'Manual', 'manual.exe')], dirs: [path.join(root, 'SteamLike')] },
      ignored: [path.join(root, 'Old Game')],
    });
    const mine = list.filter(g => g.dir.startsWith(root));
    assert.deepEqual(
      mine.map(g => [g.name, path.basename(g.exe), g.source]),
      [['Vitagi', 'Vitagi.exe', 'folder']]
    );
  }
);

test('not Windows: nothing to look for', async () => {
  assert.deepEqual(await findOtherGames({ platform: 'linux' }), []);
});
