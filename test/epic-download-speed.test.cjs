// Epic downloads: shared file handles, chunks unpacked off the main thread,
// files prepared and checked several at a time. Run via `npm test`.
const test = require('node:test'),
  assert = require('node:assert/strict'),
  crypto = require('node:crypto'),
  fs = require('node:fs'),
  fsp = require('node:fs/promises'),
  os = require('node:os'),
  path = require('node:path');
require('electron');
const saves = require('../src/epic-saves.cjs');
const { EpicInstaller, FilePool, fileSha1 } = require('../src/main/epic-install.cjs');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-speed-'));

// Counts fsp.open calls while fn runs.
async function countOpens(fn) {
  const real = fsp.open;
  let n = 0;
  fsp.open = (...a) => {
    n++;
    return real(...a);
  };
  try {
    await fn();
  } finally {
    fsp.open = real;
  }
  return n;
}

test('file pool: workers writing into one file share a single handle', async () => {
  const file = path.join(tmp(), 'a.bin');
  fs.writeFileSync(file, Buffer.alloc(16 * 1024));
  const pool = new FilePool();
  const parts = Array.from({ length: 16 }, () => crypto.randomBytes(1024));
  const opens = await countOpens(() =>
    Promise.all(parts.map((b, i) => pool.write(file, b, 0, b.length, i * 1024)))
  );
  await pool.closeAll();
  assert.equal(opens, 1);
  assert.deepEqual(fs.readFileSync(file), Buffer.concat(parts));
});

test('file pool: stays near its size and never closes a handle that is being written', async () => {
  const dir = tmp();
  const files = Array.from({ length: 12 }, (_, i) => path.join(dir, `${i}.bin`));
  for (const f of files) fs.writeFileSync(f, Buffer.alloc(4096));
  const pool = new FilePool(3);
  const data = crypto.randomBytes(4096);
  await Promise.all(
    Array.from({ length: 48 }, (_, i) =>
      pool.write(files[i % files.length], data, (i >> 4) * 1024, 1024, (i >> 4) * 1024)
    )
  );
  assert.ok(pool.open.size <= 3, `${pool.open.size} handles open`);
  await pool.closeAll();
  for (const f of files) assert.deepEqual(fs.readFileSync(f).subarray(0, 3072), data.subarray(0, 3072));
  await assert.rejects(pool.write(path.join(dir, 'missing.bin'), data, 0, 1, 0));
  assert.equal(pool.open.size, 0, 'a failed open is not kept');
});

test('chunks unpacked in the thread pool equal the ones unpacked in place', async () => {
  const body = Buffer.from('nexus '.repeat(100000).slice(0, 500000));
  const { bytes, info } = saves.writeChunk(body);
  const a = saves.readChunk(bytes);
  const b = await saves.readChunkAsync(bytes);
  assert.deepEqual(b.guid, a.guid);
  assert.ok(b.data.equals(a.data));
  assert.ok(Buffer.from(await crypto.subtle.digest('SHA-1', b.data)).equals(info.sha));
  await assert.rejects(saves.readChunkAsync(Buffer.alloc(80)));
});

test('file check: small and large files, damaged ones in manifest order', async () => {
  const dir = tmp();
  const make = (name, size) => {
    const b = crypto.randomBytes(size);
    fs.writeFileSync(path.join(dir, name), b);
    return { filename: name, size, hash: crypto.createHash('sha1').update(b).digest(), parts: [] };
  };
  const files = [
    make('big1.pak', 17 * 1024 * 1024),
    make('s1.txt', 10),
    make('mid.bin', 5 * 1024 * 1024),
    make('s2.txt', 2000),
    make('big2.pak', 16 * 1024 * 1024),
    ...Array.from({ length: 30 }, (_, i) => make(`many/${i}.dat`.replace('/', '_'), 100 + i)),
  ];
  assert.ok((await fileSha1(path.join(dir, 's1.txt'), 10)).equals(files[1].hash));
  assert.ok((await fileSha1(path.join(dir, 'mid.bin'), 5 * 1024 * 1024)).equals(files[2].hash));
  fs.writeFileSync(path.join(dir, 's2.txt'), crypto.randomBytes(2000)); // damaged
  fs.rmSync(path.join(dir, 'big2.pak')); // missing
  const e = new EpicInstaller({ publicFetch: async () => new Response(''), hub: null });
  const job = { installDir: dir };
  const bad = await e.badFiles(job, { files }, null, false);
  assert.deepEqual(bad, ['s2.txt', 'big2.pak']);
});

test('files are prepared several at a time, at their full size, in new folders', async () => {
  const dir = tmp();
  const files = Array.from({ length: 40 }, (_, i) => ({ filename: `d${i % 5}/sub/f${i}.bin`, size: i * 100 }));
  const e = new EpicInstaller({ publicFetch: async () => new Response('') });
  await e.prepareFiles({ installDir: dir }, files, false);
  for (const f of files) assert.equal(fs.statSync(path.join(dir, f.filename)).size, f.size);
  await e.prepareFiles({ installDir: dir }, files, true);
  assert.equal(fs.statSync(path.join(dir, 'd1/sub/f6.bin.nexus-new')).size, 600);
  await assert.rejects(e.prepareFiles({ installDir: dir, pause: true }, files, false), /./);
});

test('large files are hashed in worker threads, several at once; errors come back', async () => {
  const { HashPool } = require('../src/main/hash-pool.cjs');
  const dir = tmp();
  const pool = new HashPool(3, 50);
  const files = Array.from({ length: 6 }, (_, i) => {
    const b = crypto.randomBytes(1024 * 1024 * (i + 1) + i);
    const f = path.join(dir, `${i}.bin`);
    fs.writeFileSync(f, b);
    return { f, hash: crypto.createHash('sha1').update(b).digest() };
  });
  const got = await Promise.all(files.map(x => pool.sha1(x.f)));
  got.forEach((h, i) => assert.ok(h.equals(files[i].hash), `file ${i}`));
  assert.ok(pool.workers.length <= 3);
  await assert.rejects(pool.sha1(path.join(dir, 'missing.bin')), e => e.code === 'ENOENT');
  pool.close();
  assert.ok((await pool.sha1(files[0].f)).equals(files[0].hash), 'workers come back after close');
  pool.close();
});
