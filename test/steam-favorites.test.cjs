'use strict';
// «Избранное» follows the favourites of the Steam client.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SteamFavorites } = require('../src/main/steam-favorites.cjs');

const A = '76561198000000001';
const B = '76561198000000002';
const gameOf = app => (app === '999' ? null : `steam:${app}`);
function make(ids = [A], roots = []) {
  const library = { local: { steamRoots: roots }, rebuilds: 0, rebuild: () => library.rebuilds++ };
  const favorites = new SteamFavorites({ accounts: { connected: () => ids.map(id => ({ id })) } }, library);
  return { favorites, library };
}

test('Steam favourites: added and removed in Steam, own choices in Nexus stay', () => {
  const { favorites } = make();
  const s = { favorites: ['epic:Hades'] };
  assert.equal(favorites.apply(s, gameOf), false, 'nothing read yet');
  favorites.lists.set(A, ['10', '20', '999']);
  assert.equal(favorites.apply(s, gameOf), true);
  assert.deepEqual(s.favorites, ['epic:Hades', 'steam:10', 'steam:20']);
  assert.equal(favorites.apply(s, gameOf), false, 'no change, nothing to save');
  // The game the library did not have yet comes once it does.
  favorites.apply(s, app => `steam:${app}`);
  assert.ok(s.favorites.includes('steam:999'));
  // Taken out in Nexus: Steam does not bring it back.
  s.favorites = s.favorites.filter(x => x !== 'steam:10');
  favorites.apply(s, gameOf);
  assert.ok(!s.favorites.includes('steam:10'));
  // Taken out in Steam: gone here too; the Epic game stays.
  favorites.lists.set(A, ['10', '999']);
  favorites.apply(s, gameOf);
  assert.deepEqual(s.favorites, ['epic:Hades', 'steam:999']);
});

test('Steam favourites: a game is kept while another account has it', () => {
  const { favorites } = make([A, B]);
  const s = { favorites: [] };
  favorites.lists.set(A, ['10']).set(B, ['10']);
  favorites.apply(s, gameOf);
  favorites.lists.set(A, []);
  favorites.apply(s, gameOf);
  assert.deepEqual(s.favorites, ['steam:10']);
  favorites.lists.set(B, []);
  favorites.apply(s, gameOf);
  assert.deepEqual(s.favorites, []);
});

test('Steam favourites: read from the client file and again when it changes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-fav-'));
  const { favorites, library } = make([A], [root]);
  const [dir] = favorites.folders(A);
  const file = path.join(dir, 'cloud-storage-namespace-1.json');
  const write = entries => fs.writeFileSync(file, JSON.stringify(entries));
  const fav = added => {
    const key = 'user-collections.favorite';
    return [[key, { key, value: JSON.stringify({ id: 'favorite', name: 'Избранное', added, removed: [] }) }]];
  };
  let deadline;
  try {
    await favorites.read(A);
    assert.equal(library.rebuilds, 0, 'no file: nothing happens');
    fs.mkdirSync(dir, { recursive: true });
    write(fav([10]));
    await favorites.read(A);
    assert.deepEqual(favorites.lists.get(A), ['10']);
    assert.equal(library.rebuilds, 1);
    await favorites.read(A);
    assert.equal(library.rebuilds, 1, 'the same list does not rebuild the library');
    write([]);
    await favorites.read(A);
    assert.deepEqual(favorites.lists.get(A), ['10'], 'a file without favourites removes nothing');
    const noticed = new Promise((resolve, reject) => {
      library.rebuild = resolve;
      deadline = setTimeout(() => reject(Error('not noticed')), 15000);
    });
    write(fav([10, 20]));
    await noticed;
    assert.deepEqual(favorites.lists.get(A), ['10', '20']);
  } finally {
    clearTimeout(deadline);
    favorites.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
