'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const {
  assertPlatform, createReporter, download, verify, ensureInstalled, instanceMutexName, isRunning, launch
} = require('./launcher.cjs');

function output(isTTY) {
  const stream = { isTTY, text: '', write(chunk) { stream.text += chunk; } };
  return stream;
}

function recorder() {
  const lines = [];
  return { lines, end() {}, status(text) { lines.push(text); }, download(label) { lines.push(label); return () => {}; } };
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'track-npm-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

function fakeRelease(localAppData, options = {}) {
  const payload = Buffer.from('fake ZIP bytes');
  const hash = createHash('sha256').update(payload).digest('hex');
  const urls = [];
  let extractions = 0;
  return {
    urls,
    get extractions() { return extractions; },
    install: {
      localAppData,
      packageVersion: '1.4.1',
      async downloadFile(url, destination, onProgress) {
        urls.push(url);
        if (options.offline) throw new Error('offline');
        const content = url.endsWith('.sha256')
          ? `${options.badHash ? '0'.repeat(64) : hash}  Track-1.4.1-win-x64.zip`
          : payload;
        onProgress?.(0, content.length);
        await fs.writeFile(destination, content);
        onProgress?.(content.length, content.length);
        if (options.partial && url.endsWith('.zip')) throw new Error('connection lost');
      },
      async extractArchive(archive, destination) {
        extractions++;
        if (options.brokenZip) throw new Error('invalid ZIP');
        const publish = path.join(destination, 'Track-1.4.1-win-x64', 'publish');
        await fs.mkdir(publish, { recursive: true });
        if (!options.missingExe) await fs.writeFile(path.join(publish, 'Track.exe'), 'fake exe');
      }
    }
  };
}

test('unsupported platforms are rejected before downloading', () => {
  assert.doesNotThrow(() => assertPlatform('win32', 'x64'));
  assert.throws(() => assertPlatform('linux', 'x64'), /Windows x64/);
  assert.throws(() => assertPlatform('win32', 'arm64'), /Windows x64/);
});

test('first launch verifies, extracts and caches; subsequent launch works offline', async t => {
  const root = await fixture(t);
  const release = fakeRelease(root);
  const exe = await ensureInstalled(release.install);
  assert.equal(await fs.readFile(exe, 'utf8'), 'fake exe');
  assert.deepEqual(release.urls, [
    'https://github.com/katsSeges/track/releases/download/v1.4.1/Track-1.4.1-win-x64.zip.sha256',
    'https://github.com/katsSeges/track/releases/download/v1.4.1/Track-1.4.1-win-x64.zip'
  ]);
  const offline = fakeRelease(root, { offline: true });
  assert.equal(await ensureInstalled({ ...offline.install, launcher: 'C:\\new npm\\cli.cjs' }), exe);
  assert.equal(offline.urls.length, 0);
  assert.equal(await fs.readFile(path.join(path.dirname(exe), 'track-npm-startup.txt'), 'utf8'),
    `"${process.execPath}" "C:\\new npm\\cli.cjs"`);
  assert.deepEqual(await fs.readdir(path.join(root, 'TrackNpm')), ['1.4.1']);
});

for (const failure of ['badHash', 'partial', 'offline', 'brokenZip', 'missingExe']) {
  test(`${failure} never leaves a usable cache or partial files; retry succeeds`, async t => {
    const root = await fixture(t);
    const release = fakeRelease(root, { [failure]: true });
    await assert.rejects(ensureInstalled(release.install));
    assert.deepEqual(await fs.readdir(path.join(root, 'TrackNpm')), []);
    if (failure === 'badHash') assert.equal(release.extractions, 0);
    await ensureInstalled(fakeRelease(root).install);
  });
}

test('a different npm version downloads its matching release without overwriting the old cache', async t => {
  const root = await fixture(t);
  const old = path.join(root, 'TrackNpm', '1.4.0');
  await fs.mkdir(old, { recursive: true });
  await fs.writeFile(path.join(old, 'Track.exe'), 'old running app');
  const release = fakeRelease(root);
  await ensureInstalled(release.install);
  assert.equal(await fs.readFile(path.join(old, 'Track.exe'), 'utf8'), 'old running app');
  assert.equal(release.urls.length, 2);
});

test('simultaneous launchers safely share an atomic install', async t => {
  const root = await fixture(t);
  const release = fakeRelease(root);
  const results = await Promise.all([ensureInstalled(release.install), ensureInstalled(release.install)]);
  assert.equal(results[0], results[1]);
  assert.deepEqual(await fs.readdir(path.join(root, 'TrackNpm')), ['1.4.1']);
});

test('invalid or wrong-asset checksum files are rejected', async t => {
  const root = await fixture(t);
  const archive = path.join(root, 'asset.zip');
  const checksum = `${archive}.sha256`;
  await fs.writeFile(archive, 'payload');
  for (const text of ['<html>error</html>', `${'a'.repeat(64)}  wrong.zip`]) {
    await fs.writeFile(checksum, text);
    await assert.rejects(verify(archive, checksum, 'asset.zip'), /Invalid release checksum/);
  }
});

test('HTTP errors and interrupted streams propagate; successful downloads stream to disk', async t => {
  const root = await fixture(t);
  const destination = path.join(root, 'download');
  await assert.rejects(download('https://example.test/asset', destination, undefined,
    async () => new Response('', { status: 404 })), /Download failed \(404\)/);
  await download('https://example.test/asset', destination, undefined, async (url, options) => {
    assert.match(options.headers['User-Agent'], /^track-tray\//);
    return new Response('downloaded');
  });
  assert.equal(await fs.readFile(destination, 'utf8'), 'downloaded');
  await assert.rejects(download('https://example.test/asset', path.join(root, 'partial'), undefined, async () =>
    new Response(new ReadableStream({ start(controller) { controller.error(new Error('interrupted')); } }))),
  /interrupted/);
});

test('invalid version and missing cache location fail clearly', async () => {
  await assert.rejects(ensureInstalled({ localAppData: '' }), /LOCALAPPDATA/);
  await assert.rejects(ensureInstalled({ localAppData: 'unused', packageVersion: '../other' }), /three-part/);
});

test('first install reports each step; a cached launch is quiet', async t => {
  const root = await fixture(t);
  const report = recorder();
  await ensureInstalled({ ...fakeRelease(root).install, report });
  assert.deepEqual(report.lines, ['Downloading Track v1.4.1', 'Verifying SHA-256 checksum...', 'Extracting...']);
  const cached = recorder();
  await ensureInstalled({ ...fakeRelease(root).install, report: cached });
  assert.deepEqual(cached.lines, []);
});

test('terminal output shows size and in-place progress; redirected output stays line-based', () => {
  let clock = 0;
  const tty = output(true);
  const report = createReporter(tty, () => clock);
  const progress = report.download('Downloading Track v1.4.1');
  const total = 100 * 1_048_576;
  progress(0, total);
  progress(10 * 1_048_576, total);
  progress(20 * 1_048_576, total); // throttled: same instant
  clock = 500;
  progress(42 * 1_048_576, total);
  progress(total, total);
  report.status('Verifying SHA-256 checksum...');
  assert.equal(tty.text, 'Downloading Track v1.4.1 (100.0 MB)...\n'
    + '\r  10% (10.0 MB of 100.0 MB)  \r  42% (42.0 MB of 100.0 MB)  \r  100% (100.0 MB of 100.0 MB)  \n'
    + 'Verifying SHA-256 checksum...\n');

  const unknown = output(true);
  const partial = createReporter(unknown, () => 0);
  partial.download('Downloading Track v1.4.1')(1_048_576, 0);
  partial.end();
  assert.equal(unknown.text, 'Downloading Track v1.4.1...\n\r  1.0 MB  \n');

  const piped = output(false);
  const plain = createReporter(piped);
  const steps = plain.download('Downloading Track v1.4.1');
  steps(0, total);
  steps(total, total);
  plain.status('Extracting...');
  assert.equal(piped.text, 'Downloading Track v1.4.1 (100.0 MB)...\nExtracting...\n');
});

test('downloads report Content-Length progress', async t => {
  const root = await fixture(t);
  const calls = [];
  await download('https://example.test/asset', path.join(root, 'asset'),
    (received, total) => calls.push([received, total]),
    async () => new Response('12345', { headers: { 'content-length': '5' } }));
  assert.deepEqual(calls[0], [0, 5]);
  assert.deepEqual(calls.at(-1), [5, 5]);
});

test('launch starts Track and says where to find it, or reports an existing instance', async () => {
  const run = async ({ running, args = [] }) => {
    const report = recorder();
    const started = [];
    await launch(args, {
      report,
      packageVersion: '1.4.1',
      install: async options => { assert.equal(options.report, report); return 'C:\\Track.exe'; },
      running: async () => running,
      startTrack: async (exe, startArgs) => started.push([exe, startArgs])
    });
    return { lines: report.lines, started };
  };
  assert.deepEqual(await run({ running: false }), {
    lines: ['Track v1.4.1 is running in the system tray (check the ^ overflow).'],
    started: [['C:\\Track.exe', []]]
  });
  assert.deepEqual(await run({ running: true }), {
    lines: ['Track is already running in the system tray (check the ^ overflow).'],
    started: []
  });
  assert.equal((await run({ running: true, args: ['--render-icons', 'x'] })).started.length, 1);
});

test('isRunning detects the single-instance mutex', { skip: process.platform !== 'win32' }, async t => {
  assert.equal(instanceMutexName(''), 'Local\\Track.TrayApp.SingleInstance');
  const name = instanceMutexName(`test-${randomUUID()}`);
  assert.match(name, /^Local\\Track\.TrayApp\.SingleInstance\.[0-9A-F]{16}$/);
  assert.equal(await isRunning(name), false);
  const holder = spawn('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    "$m = [System.Threading.Mutex]::new($true, $env:TRACK_MUTEX); 'ready'; [Console]::In.ReadLine() | Out-Null"],
  { env: { ...process.env, TRACK_MUTEX: name }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  t.after(() => holder.kill());
  await new Promise((resolve, reject) => {
    holder.once('error', reject);
    holder.stdout.on('data', data => { if (String(data).includes('ready')) resolve(); });
  });
  assert.equal(await isRunning(name), true);
});

test('npm version matches the app and release tag', async () => {
  const { version } = require('./package.json');
  const project = await fs.readFile(path.join(__dirname, '..', 'src', 'Track.App', 'Track.App.csproj'), 'utf8');
  assert.equal(version, /<Version>([^<]+)<\/Version>/.exec(project)[1]);
  if (process.env.GITHUB_REF_TYPE === 'tag') assert.equal(`v${version}`, process.env.GITHUB_REF_NAME);
});

test('real v1.4.1 release downloads, verifies and extracts without starting Track',
  { skip: process.env.TRACK_NPM_SMOKE !== '1' }, async t => {
    assertPlatform();
    const localAppData = await fixture(t);
    const exe = await ensureInstalled({ localAppData, packageVersion: '1.4.1' });
    assert.ok((await fs.stat(exe)).size > 100_000_000);
    const file = await fs.open(exe);
    try {
      const signature = Buffer.alloc(2);
      await file.read(signature, 0, 2, 0);
      assert.equal(signature.toString(), 'MZ');
    } finally {
      await file.close();
    }
  });
