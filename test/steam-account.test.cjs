'use strict';
// The Steam account a game is played in: Steam Cloud gives the game the saves of the
// account the Steam client is signed in to, so Nexus switches it to the player's.
const test = require('node:test');
const assert = require('node:assert/strict');
const electron = require('electron');
const sa = require('../src/main/steam-account.cjs');
const { ActionsService } = require('../src/main/actions.cjs');

const A = '76561198000000001';
const B = '76561198000000002';
const LOGIN_USERS = `"users"
{
	"${A}" { "AccountName" "alice" "RememberPassword" "1" "MostRecent" "0" }
	"${B}" { "AccountName" "bob" "RememberPassword" "1" "MostRecent" "1" }
}`;

test('the client account: from the running client, or the one it signs in to next', async () => {
  assert.deepEqual(
    sa.parseLoginUsers(LOGIN_USERS).map(u => [u.steamId, u.accountName, u.remember]),
    [
      [A, 'alice', true],
      [B, 'bob', true],
    ]
  );
  // ActiveUser is the 32-bit account id.
  const running = async (_exe, args) => ({
    stdout: args.includes('ActiveUser')
      ? `    ActiveUser    REG_DWORD    0x${(BigInt(B) - 76561197960265728n).toString(16)}\n`
      : '',
  });
  assert.equal((await sa.clientAccount({ running: true, run: running })).steamId, B);
  // Closed: AutoLoginUser (the account name) in loginusers.vdf.
  const fs = require('node:fs'),
    os = require('node:os'),
    path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-steam-'));
  fs.mkdirSync(path.join(root, 'config'));
  fs.writeFileSync(path.join(root, 'config', 'loginusers.vdf'), LOGIN_USERS);
  const closed = async (_exe, args) => ({
    stdout: args.includes('AutoLoginUser') ? '    AutoLoginUser    REG_SZ    alice\n' : '',
  });
  assert.equal((await sa.clientAccount({ running: false, root, run: closed })).steamId, A);
  // Switching writes the account name; an account Steam does not remember: its sign-in.
  const calls = [];
  const rec = async (_exe, args) => (calls.push(args), { stdout: '' });
  assert.equal(await sa.setNextAccount(B, { root, run: rec }), 'auto');
  assert.ok(calls[0].includes('bob'));
  assert.equal(await sa.setNextAccount('76561198000000009', { root, run: rec }), 'login');
  fs.rmSync(root, { recursive: true, force: true });
});

function rig({ owners, client, running = true, answers = [] }) {
  const settings = {};
  const ctx = {
    settings,
    storage: { saveSettings() {} },
    library: { local: { steamRoots: [] } },
    log: { warn() {}, info() {} },
    accounts: {
      connected: () => [
        { id: A, name: 'Алиса' },
        { id: B, name: 'Боб' },
      ],
    },
  };
  const actions = new ActionsService(ctx);
  actions.platform = 'win32';
  actions.steamRunning = async () => running;
  actions.steamRoot = () => null;
  actions.sleep = async () => {};
  const asked = [];
  const original = {
    show: electron.dialog.showMessageBox,
    client: sa.clientAccount,
    next: sa.setNextAccount,
  };
  electron.dialog.showMessageBox = async (_w, o) => (asked.push(o), { response: answers.shift() ?? 0 });
  sa.clientAccount = async () => (client ? { steamId: client } : null);
  const switched = [];
  sa.setNextAccount = async id => (switched.push(id), 'auto');
  const restore = () => {
    electron.dialog.showMessageBox = original.show;
    sa.clientAccount = original.client;
    sa.setNextAccount = original.next;
  };
  return { actions, asked, switched, settings, restore, offer: { appId: '10', accountIds: owners } };
}

test("Steam open in another person's account: Nexus offers to restart it in the player's account", async () => {
  // Only B owns the game, Steam is signed in to A.
  const r = rig({ owners: [B], client: A, running: false });
  try {
    const who = await r.actions.steamPlayer(r.offer, { name: 'Игра' }, 'steam.exe');
    assert.match(r.asked[0].message, /Steam войдёт в аккаунт «Алиса», а играть в «Игра» будет «Боб»/);
    assert.equal(r.asked[0].buttons.length, 2, 'no «play as Алиса»: she does not own it');
    assert.deepEqual(r.switched, [B]);
    assert.deepEqual(who, { wasOpen: false, signIn: false });
  } finally {
    r.restore();
  }
});

test('the right account already: no question; several owners: asked once and remembered', async () => {
  let r = rig({ owners: [A, B], client: A });
  try {
    // Both own it: the client's account plays, nothing asked.
    assert.deepEqual(await r.actions.steamPlayer(r.offer, null, 'steam.exe'), { go: true });
    assert.equal(r.asked.length, 0);
  } finally {
    r.restore();
  }
  // Both own it, the client account cannot be told: who plays is asked and kept.
  r = rig({ owners: [A, B], client: null, answers: [1] });
  try {
    assert.deepEqual(await r.actions.steamPlayer(r.offer, null, 'steam.exe'), { go: true });
    assert.match(r.asked[0].message, /В каком аккаунте Steam играть/);
    assert.equal(r.settings.steamPlayAs['10'], B);
  } finally {
    r.restore();
  }
  // Cancel stops the start.
  r = rig({ owners: [B], client: A, answers: [1] });
  try {
    assert.deepEqual(await r.actions.steamPlayer(r.offer, null, 'steam.exe'), { canceled: true });
    assert.equal(r.switched.length, 0);
  } finally {
    r.restore();
  }
});
