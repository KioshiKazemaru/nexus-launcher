'use strict';
// Notifications about friends: about everyone, or only the friends chosen in the settings.
const test = require('node:test'),
  assert = require('node:assert/strict');
const p = require('../src/presence.cjs');
const { registerSocialIpc } = require('../src/main/ipc/social.cjs');

const STEAM = '76561198012345678',
  EPIC = '0123456789abcdef0123456789abcdef';

test('notify about: everyone by default, only the chosen ones when selected', () => {
  assert.equal(p.notifyAbout({}, 'steam', STEAM), true);
  assert.equal(p.notifyAbout({ notifyWho: 'all', notifyFriends: [] }, 'steam', STEAM), true);
  const s = { notifyWho: 'selected', notifyFriends: [`epic:${EPIC}`] };
  assert.equal(p.notifyAbout(s, 'epic', EPIC), true);
  assert.equal(p.notifyAbout(s, 'steam', STEAM), false);
  assert.equal(p.notifyAbout({ notifyWho: 'selected' }, 'steam', STEAM), false, 'nobody chosen: nobody');
});

test('the settings accept the choice and the friends, and refuse anything else', async () => {
  const handlers = {};
  const settings = {};
  let saved = 0;
  const ctx = {
    settings,
    hub: { reply: () => ({}) },
    storage: { saveSettings: () => saved++ },
    overlay: { reconfigure() {} },
    presence: { applyAll() {} },
  };
  registerSocialIpc((name, fn) => (handlers[name] = fn), ctx);
  const set = (name, value) => handlers.presenceSetting({ name, value });
  await set('notifyWho', 'selected');
  assert.equal(settings.notifyWho, 'selected');
  await set('notifyFriend', { key: `steam:${STEAM}`, on: true });
  await set('notifyFriend', { key: `epic:${EPIC}`, on: true });
  await set('notifyFriend', { key: `steam:${STEAM}`, on: true });
  assert.deepEqual(settings.notifyFriends, [`epic:${EPIC}`, `steam:${STEAM}`], 'once each');
  await set('notifyFriend', { key: `epic:${EPIC}`, on: false });
  assert.deepEqual(settings.notifyFriends, [`steam:${STEAM}`]);
  await assert.rejects(set('notifyWho', 'some'), /Неизвестная настройка/);
  await assert.rejects(set('notifyFriend', { key: 'steam:<b>', on: true }), /Неизвестный друг/);
  assert.equal(saved, 5);
});
