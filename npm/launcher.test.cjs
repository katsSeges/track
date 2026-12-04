'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { assertPlatform, download, verify, ensureInstalled } = require('./launcher.cjs');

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
      async downloadFile(url, destination) {
        urls.push(url);
        if (options.offline) throw new Error('offline');
        const content = url.endsWith('.sha256')
          ? `${options.badHash ? '0'.repeat(64) : hash}  Track-1.4.1-win-x64.zip`
          : payload;
        await fs.writeFile(destination, content);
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
  await assert.rejects(download('https://example.test/asset', destination,
    async () => new Response('', { status: 404 })), /Download failed \(404\)/);
  await download('https://example.test/asset', destination, async (url, options) => {
    assert.match(options.headers['User-Agent'], /^track-tray\//);
    return new Response('downloaded');
  });
  assert.equal(await fs.readFile(destination, 'utf8'), 'downloaded');
  await assert.rejects(download('https://example.test/asset', path.join(root, 'partial'), async () =>
    new Response(new ReadableStream({ start(controller) { controller.error(new Error('interrupted')); } }))),
  /interrupted/);
});

test('invalid version and missing cache location fail clearly', async () => {
  await assert.rejects(ensureInstalled({ localAppData: '' }), /LOCALAPPDATA/);
  await assert.rejects(ensureInstalled({ localAppData: 'unused', packageVersion: '../other' }), /three-part/);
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
