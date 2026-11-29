'use strict';
// A picture into a Steam chat: begin → PUT to the cloud → commit with the friend.
const test = require('node:test');
const assert = require('node:assert/strict');
const { uploadChatImage, steam64, checkImage } = require('../src/steam-chat-upload.cjs');

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const image = {
  name: 'shot.png',
  type: 'image/png',
  data: new Uint8Array([1, 2, 3, 4]),
  width: 10,
  height: 20,
};

test('three steps like Steam web chat; the friend id goes to the commit as SteamID64', async () => {
  const calls = [];
  const sessionFetch = async (url, opts) => {
    const fields = Object.fromEntries(opts.body.entries());
    calls.push({ url, fields });
    if (url.includes('beginfileupload'))
      return json({
        success: 1,
        hmac: 'h1',
        timestamp: 123,
        result: {
          ugcid: '555',
          use_https: 1,
          url_host: 'cloud.example',
          url_path: '/put/here',
          request_headers: [
            { name: 'Content-Type', value: 'image/png' },
            { name: 'Content-Length', value: '4' },
            { name: 'x-ms-blob-type', value: 'BlockBlob' },
          ],
        },
      });
    return json({
      success: 1,
      result: { details: { url: 'https://images.steamusercontent.com/ugc/1/ABC/' } },
    });
  };
  const puts = [];
  const cloudFetch = async (url, opts) => (puts.push({ url, opts }), { ok: true, status: 201 });
  const r = await uploadChatImage({ sessionFetch, cloudFetch, sessionId: 'sid', friendId: '12345', image });
  assert.equal(r.url, 'https://images.steamusercontent.com/ugc/1/ABC/');
  assert.match(calls[0].url, /chat\/beginfileupload\/\?l=russian$/);
  assert.equal(calls[0].fields.sessionid, 'sid');
  assert.equal(calls[0].fields.file_size, '4');
  assert.equal(calls[0].fields.file_image_width, '10');
  assert.equal(puts[0].url, 'https://cloud.example/put/here');
  assert.equal(puts[0].opts.method, 'PUT');
  assert.equal(puts[0].opts.headers['Content-Length'], undefined, 'set by fetch itself');
  assert.equal(puts[0].opts.headers['x-ms-blob-type'], 'BlockBlob');
  assert.match(calls[1].url, /chat\/commitfileupload\/$/);
  assert.equal(calls[1].fields.friend_steamid, '76561197960278073');
  assert.equal(calls[1].fields.ugcid, '555');
  assert.equal(calls[1].fields.hmac, 'h1');
  assert.equal(calls[1].fields.success, '1');
  assert.equal(calls[1].fields.file_sha, calls[0].fields.file_sha);
});

test('Steam errors and bad pictures are clear', async () => {
  const sessionFetch = async () => json({ success: 0, message: 'Too many uploads' }, 429);
  await assert.rejects(
    uploadChatImage({ sessionFetch, sessionId: 'sid', friendId: '1', image }),
    /Too many uploads/
  );
  await assert.rejects(
    uploadChatImage({ sessionFetch, sessionId: '', friendId: '1', image }),
    /сессии Steam/
  );
  assert.throws(() => checkImage({ ...image, type: 'image/bmp' }), /PNG, JPG/);
  assert.throws(() => checkImage({ ...image, data: new Uint8Array(11 * 1024 * 1024) }), /10 МБ/);
  assert.equal(steam64('76561198000000000'), '76561198000000000');
  assert.throws(() => steam64('x1'));
});
