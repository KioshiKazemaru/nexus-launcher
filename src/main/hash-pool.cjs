'use strict';
// SHA-1 of whole files on other CPU cores. The check after a download reads the
// whole game; hashing it in the main process kept one core busy (about 2 GB/s)
// and held up the window meanwhile. Each worker thread reads and hashes one file
// at a time. The workers' code is inline (no file of its own): it also runs from
// app.asar, and a worker cannot start from a file inside it.

const os = require('node:os');
const { Worker } = require('node:worker_threads');

const WORKER_CODE = `
const { parentPort } = require('node:worker_threads');
const fs = require('node:fs');
const crypto = require('node:crypto');
const buf = Buffer.allocUnsafe(16 * 1024 * 1024);
parentPort.on('message', ({ id, file }) => {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const hash = crypto.createHash('sha1');
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0; ) hash.update(buf.subarray(0, n));
    const out = hash.digest();
    parentPort.postMessage({ id, hash: out.buffer.slice(out.byteOffset, out.byteOffset + out.length) });
  } catch (e) {
    parentPort.postMessage({ id, error: e.message, code: e.code });
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
});
`;

class HashPool {
  constructor(size = Math.max(1, Math.min(4, os.availableParallelism() - 1)), idleMs = 30000) {
    this.size = size;
    this.idleMs = idleMs;
    this.workers = []; // { worker, busy }
    this.waiting = []; // { file, resolve, reject }
    this.pending = new Map(); // id → { resolve, reject, slot }
    this.seq = 0;
  }
  sha1(file) {
    return new Promise((resolve, reject) => {
      this.waiting.push({ file, resolve, reject });
      this.pump();
    });
  }
  spawn() {
    const slot = { worker: new Worker(WORKER_CODE, { eval: true }), busy: false };
    slot.worker.unref(); // never keeps Nexus (or a test) running
    slot.worker.on('message', m => {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      slot.busy = false;
      if (m.error) p.reject(Object.assign(Error(m.error), { code: m.code }));
      else p.resolve(Buffer.from(m.hash));
      this.pump();
    });
    // A dead worker fails its file; the next file gets a new worker.
    const dead = e => {
      this.workers = this.workers.filter(s => s !== slot);
      for (const [id, p] of this.pending)
        if (p.slot === slot) {
          this.pending.delete(id);
          p.reject(e instanceof Error ? e : Error('hash worker stopped'));
        }
      this.pump();
    };
    slot.worker.on('error', dead);
    slot.worker.on('exit', () => dead(Error('hash worker stopped')));
    this.workers.push(slot);
    return slot;
  }
  pump() {
    clearTimeout(this.idleTimer);
    while (this.waiting.length) {
      let slot = this.workers.find(s => !s.busy);
      if (!slot && this.workers.length < this.size) {
        try {
          slot = this.spawn();
        } catch (e) {
          // No worker threads at all: the caller hashes in the main process.
          for (const w of this.waiting.splice(0)) w.reject(Object.assign(e, { noWorkers: true }));
          return;
        }
      }
      if (!slot) return;
      const { file, resolve, reject } = this.waiting.shift();
      const id = ++this.seq;
      slot.busy = true;
      this.pending.set(id, { resolve, reject, slot });
      slot.worker.postMessage({ id, file });
    }
    if (!this.pending.size && this.workers.length) {
      this.idleTimer = setTimeout(() => this.close(), this.idleMs);
      this.idleTimer.unref?.();
    }
  }
  // Stops the workers (they come back on the next file).
  close() {
    const all = this.workers;
    this.workers = [];
    for (const s of all) {
      s.worker.removeAllListeners('exit');
      s.worker.terminate().catch(() => {});
    }
    for (const [id, p] of this.pending) {
      this.pending.delete(id);
      p.reject(Error('hash worker stopped'));
    }
  }
}

module.exports = { HashPool };
