'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { createReadStream, createWriteStream } = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const { version } = require('./package.json');

const releases = 'https://github.com/katsSeges/track/releases/download';

function assertPlatform(platform = process.platform, arch = process.arch) {
  if (platform !== 'win32' || arch !== 'x64') {
    throw new Error('Track requires Windows x64.');
  }
}

const mutexName = 'Local\\Track.TrayApp.SingleInstance';
const trayHint = 'in the system tray (check the ^ overflow)';

function megabytes(bytes) {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}

const silent = { status() {}, end() {}, download() { return () => {}; } };

// Status lines for a person at a terminal; the download line updates in place only on a TTY.
function createReporter(stream = process.stdout, now = Date.now) {
  let open = false;
  const close = () => {
    if (open) stream.write('\n');
    open = false;
  };
  return {
    end: close,
    status(text) {
      close();
      stream.write(`${text}\n`);
    },
    download(label) {
      let started = false;
      let last = -Infinity;
      return (received, total) => {
        if (!started) {
          started = true;
          close();
          stream.write(`${label}${total ? ` (${megabytes(total)})` : ''}...\n`);
        }
        if (!stream.isTTY || received === 0) return;
        const done = total > 0 && received >= total;
        if (!done && now() - last < 100) return;
        last = now();
        const text = total ? `${Math.floor((received / total) * 100)}% (${megabytes(received)} of ${megabytes(total)})`
          : `${megabytes(received)}`;
        stream.write(`\r  ${text}  `);
        open = true;
        if (done) close();
      };
    }
  };
}

async function download(url, destination, onProgress = () => {}, fetcher = fetch) {
  const response = await fetcher(url, {
    signal: AbortSignal.timeout(300_000),
    headers: { 'User-Agent': `track-tray/${version}` }
  });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  const total = Number(response.headers.get('content-length')) || 0;
  let received = 0;
  onProgress(0, total);
  await pipeline(Readable.fromWeb(response.body), async function* (source) {
    for await (const chunk of source) {
      received += chunk.length;
      onProgress(received, total);
      yield chunk;
    }
  }, createWriteStream(destination, { flags: 'wx' }));
}

async function verify(archive, checksumFile, asset) {
  const checksum = (await fs.readFile(checksumFile, 'utf8')).trim();
  const match = /^([a-f0-9]{64}) {2}(.+)$/i.exec(checksum);
  if (!match || match[2] !== asset) throw new Error('Invalid release checksum file.');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  if (hash.digest('hex') !== match[1].toLowerCase()) {
    throw new Error('Release SHA-256 mismatch; refusing to run Track.');
  }
}

async function extract(archive, destination) {
  await promisify(execFile)('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    "$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath $env:TRACK_ARCHIVE -DestinationPath $env:TRACK_STAGE"
  ], {
    windowsHide: true,
    env: { ...process.env, TRACK_ARCHIVE: archive, TRACK_STAGE: destination }
  });
}

async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return false;
  }
}

async function readText(file) {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

async function ensureInstalled({
  localAppData = process.env.LOCALAPPDATA,
  packageVersion = version,
  downloadFile = download,
  extractArchive = extract,
  launcher = path.join(__dirname, 'cli.cjs'),
  report = silent
} = {}) {
  if (!localAppData) throw new Error('LOCALAPPDATA is not set.');
  if (!/^\d+\.\d+\.\d+$/.test(packageVersion)) throw new Error('Expected a stable three-part package version.');
  const root = path.join(localAppData, 'TrackNpm');
  const target = path.join(root, packageVersion);
  const executable = path.join(target, 'Track.exe');
  const marker = path.join(target, 'track-npm-startup.txt');
  const command = `"${process.execPath}" "${launcher}"`;
  if (!(await exists(executable))) {
    await fs.mkdir(root, { recursive: true });
    const stage = await fs.mkdtemp(path.join(root, '.download-'));
    try {
      const asset = `Track-${packageVersion}-win-x64.zip`;
      const archive = path.join(stage, asset);
      const checksum = `${archive}.sha256`;
      const url = `${releases}/v${packageVersion}/${asset}`;
      await downloadFile(`${url}.sha256`, checksum);
      await downloadFile(url, archive, report.download(`Downloading Track v${packageVersion}`));
      report.status('Verifying SHA-256 checksum...');
      await verify(archive, checksum, asset);
      report.status('Extracting...');
      const unpacked = path.join(stage, 'unpacked');
      await extractArchive(archive, unpacked);
      const publish = path.join(unpacked, `Track-${packageVersion}-win-x64`, 'publish');
      await fs.access(path.join(publish, 'Track.exe'));
      await fs.writeFile(path.join(publish, 'track-npm-startup.txt'), command, { flag: 'wx' });
      try {
        await fs.rename(publish, target);
      } catch (error) {
        // A concurrent launcher may have atomically installed this version first.
        if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code) || !(await exists(executable))) throw error;
      }
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }
  // npm can be moved or upgraded without the app version changing.
  if ((await readText(marker)) === command) return executable;
  const temporary = `${marker}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, command, { flag: 'wx' });
    try {
      await fs.rename(temporary, marker);
    } catch (error) {
      // Windows rejects a rename while a concurrent launcher replaces the same marker.
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || (await readText(marker)) !== command) throw error;
    }
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return executable;
}

// Mirrors InstanceMutexName() in src/Track.App/App.xaml.cs.
function instanceMutexName(instance = process.env.TRACK_INSTANCE) {
  if (!instance) return mutexName;
  return `${mutexName}.${createHash('sha256').update(instance, 'utf8').digest('hex').toUpperCase().slice(0, 16)}`;
}

// Best effort: if the check itself fails, start Track anyway; a second copy exits on its own.
async function isRunning(name = instanceMutexName()) {
  try {
    const { stdout } = await promisify(execFile)('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      "$m = $null; if ([System.Threading.Mutex]::TryOpenExisting($env:TRACK_MUTEX, [ref]$m)) { $m.Dispose(); 'running' } else { 'stopped' }"
    ], { windowsHide: true, env: { ...process.env, TRACK_MUTEX: name } });
    return stdout.trim() === 'running';
  } catch {
    return false;
  }
}

function start(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

async function launch(args, {
  report = createReporter(),
  install = ensureInstalled,
  running = isRunning,
  startTrack = start,
  packageVersion = version
} = {}) {
  assertPlatform();
  const executable = await install({ report });
  // Arguments select developer modes (such as icon rendering) that run beside the tray app.
  if (args.length === 0 && await running()) {
    report.status(`Track is already running ${trayHint}.`);
    return;
  }
  await startTrack(executable, args);
  report.status(`Track v${packageVersion} is running ${trayHint}.`);
}

module.exports = {
  assertPlatform, createReporter, download, verify, extract, ensureInstalled, instanceMutexName, isRunning, launch
};
