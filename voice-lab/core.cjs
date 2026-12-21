const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const path = require('node:path');

let worker;
function start() {
  const proc = spawn(path.join(__dirname, 'core.exe'), ['--worker'], {
    windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  });
  const queue = [];
  let timer;
  function close(error = new Error('Rust worker stopped')) {
    if (worker !== client) return;
    worker = undefined;
    clearTimeout(timer);
    proc.kill();
    for (const job of queue.splice(0)) job.reject(error);
  }
  const client = { close, idleMs:warming ? 65000 : 30000, scan(folder, max) {
    return new Promise((resolve, reject) => {
      queue.push({ resolve, reject });
      if (queue.length === 1) {
        clearTimeout(timer);
        timer = setTimeout(close, 30000);
      }
      proc.stdin.write(max + '\0' + folder + '\n');
    });
  }};
  for (const stream of [proc, proc.stdin, proc.stdout]) stream.on('error', close);
  proc.once('close', () => close());
  createInterface({ input: proc.stdout }).on('line', line => {
    if (!queue.length || !line.endsWith('OK')) return close();
    queue.shift().resolve(line === 'OK' ? [] : line.slice(0, -3).split('\0'));
    clearTimeout(timer);
    timer = setTimeout(close, queue.length ? 30000 : client.idleMs);
  });
  return client;
}

exports.scan = async (folder, max = 3000) => {
  if (!path.isAbsolute(folder) || /[\0\r\n]/.test(folder) || !Number.isSafeInteger(max) || max < 0)
    throw new Error('Invalid scan request');
  return (worker ??= start()).scan(folder, max);
};
exports.close = () => worker?.close();

// Electron only. Cold starts never block a file listing.
const pending = new Map();
let lastCostly = -Infinity, retryAt = 0, warming = false;
async function hybridScan(folder, js, log) {
  if (process.env.POLY_RUST_SCAN === '0' || !path.isAbsolute(folder)) return js(folder);
  const now = performance.now();
  if (worker && !warming && now >= retryAt) {
    try { return await exports.scan(folder); }
    catch (err) {
      retryAt = performance.now() + 60000;
      log('Rust scan fallback: ' + err.message);
    }
  }
  const start = performance.now();
  const result = await js(folder);
  const cost = performance.now() - start;
  if (!worker && !warming && now >= retryAt && cost >= 4 && result.length) {
    if (start - lastCostly < 60000 || process.env.POLY_RUST_SCAN === '1') {
      warming = true;
      setImmediate(async () => {
        try {
          await exports.scan(folder, 0);
        } catch (err) {
          retryAt = performance.now() + 60000;
          log('Rust scan unavailable: ' + err.message);
        } finally { warming = false; }
      });
    }
    lastCostly = start;
  }
  return result;
}
exports.list = (folder, js, log = () => {}) => {
  if (!pending.has(folder)) {
    pending.set(folder,hybridScan(folder,js,log).finally(()=>pending.delete(folder)));
  }
  return pending.get(folder);
};
