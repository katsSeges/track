# Developing Track

## Build and test

```powershell
dotnet build Track.slnx -c Release
powershell -ExecutionPolicy Bypass -File scripts\test.ps1
```

`scripts\test.ps1` fails unless **Track.Core** has 100 % line, branch and method coverage. All logic lives in
Track.Core; the WPF shell (Track.App) only draws it. See [coverage-exclusions.md](coverage-exclusions.md).

To check the numbers against your own logs, `scripts\check-series.ps1` compares Track's per-day and per-hour
totals with an independent count (`scripts\independent_usage.py`) and with `ccusage`, and prints "All equal."
when they match. It needs Python and Node (for `npx ccusage`).

## Project layout

```
src/Track.Core      parsing, ingest + snapshot, pricing, periods, visibility, live status,
                    activity and sub-agents (island), settings, analytics, alerts, chat targets,
                    notifications and hotkey rules
src/Track.App       WPF tray shell: tray icon, popover, model card, island, Settings and Analytics windows, Windows glue
tests/              xUnit tests (coverage gate) and anonymized log fixtures
design/             the clickable mockups the UI was decided with (rounds 1–6)
plans/              the build plans with every phase's checks and results
docs/               coverage exclusions, release notes, README images
```

## Install from source

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -Rebuild
```

Publishes a framework-dependent build (needs the .NET 10 Desktop Runtime), copies it to
`%LOCALAPPDATA%\Programs\Track`, sets it to start with Windows and starts it. `scripts\uninstall.ps1`
removes it (add `-RemoveData` to delete settings and the snapshot too).

## Releases

CI (`.github/workflows/ci.yml`) builds and runs the tests with the coverage gate on every push and pull request.

To release:

1. Set `<Version>` in `src/Track.App/Track.App.csproj` and the same version in `npm/package.json`
   (`cd npm; npm version <version> --no-git-tag-version`). Packaging and npm tests reject mismatches,
   including a release tag that does not match.
2. Add `docs/release-notes/v<version>.md`.
3. Merge or push to `main`. No manual tag is needed.

On every push to `main`, `.github/workflows/release.yml` reads the version. If `v<version>` is already released on
GitHub and npm, the run succeeds without doing anything. Otherwise it builds, tests, installs Inno Setup, runs
`scripts\package.ps1 -RequireInstaller`, runs the installer test, attests the files, creates tag `v<version>` on the
pushed commit and publishes the ZIP, the Setup EXE and a `.sha256` for each. Neither needs .NET installed.
After the GitHub release exists, the same job publishes `track-tray` with npm provenance using OIDC
trusted publishing. Pushing a matching `v*.*.*` tag by hand still works. Runs are serialized (`concurrency: release`).
If a run fails after the GitHub release, rerun it (or push again): it sees the release and only publishes the missing
npm version. A `v<version>` tag on another commit without a release fails the run; bump the version instead.
Because npm versions are immutable, every release needs a new version.
CI (`ci.yml`) runs the same packaging and installer test on every push and pull request, so a pull request meets them before `main` releases it.
Both install a pinned Inno Setup with `scripts\installer\Install-InnoSetup.ps1` (SHA-256 and signature checked).

Package locally:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\package.ps1
```

This writes `artifacts\Track-<version>-win-x64.zip` and, when [Inno Setup 6](https://jrsoftware.org/isdl.php) is
installed, `artifacts\Track-<version>-win-x64-setup.exe`, each with a `.sha256`. Without Inno Setup it builds only the
ZIP and warns; `-RequireInstaller` makes that an error, and `-IsccPath <path>` points at a non-standard `ISCC.exe`.

**The installer** (`scripts\installer\Track.iss`) installs per user in `%LOCALAPPDATA%\Programs\Track` without admin
rights, with a Start menu shortcut, an optional desktop shortcut, a finish-page launch and an Apps & features entry.
- **Startup** is on for a new install, like the app's default. On an upgrade the live Run entry decides: Track used
  before without an entry means the user turned it off. `/TASKS` overrides. Setup writes the same quoted
  `HKCU\...\Run` value `Track` as the tray toggle and sets only `startWithWindows` in `settings.json` (other fields
  kept; invalid JSON stops Setup before installing). `TRACK_DATA` is honored.
- **A running Track** must be closed first (Setup checks the app's single-instance mutex; it never kills it).
- **Uninstall** keeps settings and usage data and removes only a startup entry pointing at its own install.
- The Setup EXE and Track.exe are not code-signed (that needs a paid certificate), so SmartScreen can warn.

**Provenance:** after the installer test and before publishing, the release job uses `actions/attest` (pinned by
commit) to create a [GitHub artifact attestation](https://docs.github.com/actions/security-for-github-actions/using-artifact-attestations/using-artifact-attestations-to-establish-provenance-for-builds)
for the ZIP, the Setup EXE and `publish\Track.exe` (the same file the ZIP and the installer contain). It is free for
public repositories, keyless (a short-lived Sigstore certificate from the job's OIDC token) and needs no secrets. The
job has `contents: write`, `id-token: write` and `attestations: write`; the workflow default is no permissions.
If attesting fails, no release is created. Anyone can check a file:

```powershell
gh attestation verify Track-1.4.1-win-x64-setup.exe --repo katsSeges/track
# stricter: only files from the release workflow
gh attestation verify Track-1.4.1-win-x64-setup.exe --repo katsSeges/track `
    --signer-workflow katsSeges/track/.github/workflows/release.yml
```

An installed copy verifies the same way (`"$env:LOCALAPPDATA\Programs\Track\Track.exe"`). This proves where a file
came from; it is not Authenticode and does not change SmartScreen. Releases up to v1.4.0 have no attestation and are
left as they are; rebuilding them would not reproduce the same bytes.

### npm package and one-time publishing setup

`npm/` is a dependency-free Node.js 20+ Windows x64 launcher. It downloads the existing versioned release
ZIP and checksum from GitHub on first run, streams and verifies SHA-256 before extraction, and atomically
renames the extracted publish directory into `%LOCALAPPDATA%\TrackNpm\<version>`. Failed downloads,
invalid checksums and failed extraction leave no installed cache. Existing caches work offline.
Checksums establish integrity relative to the GitHub release, not independent identity; npm provenance
attests the small launcher package, while the app's GitHub attestation covers the binary.

The cache is separate from `%LOCALAPPDATA%\Programs\Track`. A marker beside the cached executable
contains the quoted Node/launcher startup command. The WPF shell uses it for the Run entry and for
npm-specific update instructions, including after Windows sign-in. New npm versions use new directories;
old caches are not removed while an app may be running. npm uninstall does not remove caches, startup
entries or user data: disable Start with Windows and quit Track before uninstalling.

The app's `UpdateChecker` in Track.Core compares stable three-part GitHub release tags to the running
assembly version and persisted `behavior.lastNotifiedUpdate`. The shell checks at startup and daily
with a ten-second timeout, traces failures without interrupting the app, and never downloads or installs.
`behavior.checkForUpdates` defaults to true, independently of agent/budget notifications. Render-only
runs do not check or change notification state.

Run launcher tests and inspect exactly what would ship:

```powershell
cd npm
npm test
npm pack --dry-run
# Optional real v1.4.1 download, checksum and PowerShell extraction; never starts Track:
$env:TRACK_NPM_SMOKE = '1'
npm test
Remove-Item Env:\TRACK_NPM_SMOKE
```

No runtime dependencies or postinstall hooks are used. The package is marked `UNLICENSED` because
this repository has no license; this change does not grant an open-source license.

**Manual bootstrap (the workflow cannot create/configure your npm account):**

1. Create/sign in to an npmjs.com account, verify its email, and enable two-factor authentication.
   Install Node.js 24 LTS (npm trusted publishing requires Node >=22.14 and npm >=11.5.1).
2. Verify you own/can claim the public name `track-tray` (availability can change). Review the files
   with `cd npm; npm pack --dry-run`, then `npm login`.
3. Before the next release, bootstrap the current `1.4.1` launcher with
   `npm publish --access public` from `npm/`, completing the interactive 2FA/browser challenge.
   This is a real manual publish: **do not run it until you intend to publish**. It downloads the
   existing v1.4.1 binary, which does not yet include the new in-app update checks. Those arrive
   in the next app release. Do not rebuild or replace v1.4.1 assets.
4. On npmjs.com, open **Packages > track-tray > Settings > Trusted Publisher**, select
   **GitHub Actions**, and enter owner **katsSeges**, repository **track**, workflow filename
   **release.yml** (filename only), environment **blank**. Enable direct **npm publish** in
   allowed actions (stage-only permission is not enough). Save.
5. Publish the next new matching app/npm version through the normal release process (push to `main`).
   A new trusted-publisher configuration must complete its first successful publish within two days;
   recreate an expired configuration if necessary. After successful OIDC publishing, restrict token
   publishing in npm package settings. No `NPM_TOKEN` or `NODE_AUTH_TOKEN` secret is required.

The release workflow uses Node 24, disables package-manager caching, requests `id-token: write`,
and calls `npm publish --provenance --access public` only after the GitHub release exists.
It skips a version already on npm but never swallows npm errors.
See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for current account requirements.

**Installer test:** after packaging, `scripts\test-installer.ps1 -IsccPath '<path-to-ISCC.exe>'` compiles the
installer with a unique test AppId, temporary install and data folders and its own Start menu group, and never
enables startup. It checks: invalid settings refused, fresh install, normal launch keeps startup off, a running Track
blocks Setup, upgrades keep settings (with and without `/TASKS`), shortcut and Apps & features entries, and a clean
uninstall that keeps data. Run it locally only in a clean Windows account (no running Track, no startup entry).

## Verification switches

For checking the app without clicking around:

| Switch | Effect |
|---|---|
| `TRACK_HOME=<dir>` | read logs from another home folder |
| `TRACK_DATA=<dir>` | keep settings, snapshot and prices elsewhere |
| `TRACK_INSTANCE=<name>` | run a test copy beside the installed Track (its own single-instance name); always with its own `TRACK_DATA` |
| `TRACK_DIAG=1` | write the current state to `<data>\diag.txt` (incl. `subagent:` lines) |
| `TRACK_POINTER_FILE=<file>` | drive the island with `x,y`, `click`, `minimize`, `fullscreen` lines, and the tabs and charts with `island:tab usage`, `island:period week`, `island:bar 17`, `popover:period month`, `popover:bar 29`, and the windows with `window:settings open`, `window:analytics close` |
| `TRACK_CLOCK_OFFSET=<seconds>` | with `TRACK_DIAG=1` only: run the app's clock this far ahead (or behind) to watch midnight, week and month rollover |
| `TRACK_RENDER_TIME=<ISO timestamp>` | freeze the island render clock only; useful with fabricated logs for comparable screenshots |
| `--open`, `--card <tool>`, `--theme light\|dark` | open the popover (and card) at start |
| `--render-icons <dir>`, `--render-popover <dir>`, `--render-island <dir>`, `--render-settings <dir>`, `--render-analytics <dir>` | save PNGs and exit without changing user settings, snapshots or alert state |
| `--no-startup` | leave the "start with Windows" entry alone |

Generate source-shaped fake provider logs and point both paths at temporary folders:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\demo-home.ps1 -Path "$env:TEMP\track-demo-home"
$env:TRACK_HOME = "$env:TEMP\track-demo-home"
$env:TRACK_DATA = "$env:TEMP\track-demo-data"
.\src\Track.App\bin\Release\net10.0-windows\Track.exe --render-popover "$env:TEMP\track-after" --theme light
```

The demo generator creates fabricated logs for Claude Code, Codex, Copilot, Gemini CLI, OpenCode, Cline and Roo
Code; OpenCode's SQLite fixture is created with Python's standard `sqlite3` module. It does not create Ollama usage
because Ollama has no token data. Track's own render switches produce illustrative PNGs using a solid fallback;
they do **not** establish native Acrylic or Mica behavior, which must be observed separately on a supported Windows
host. Render mode does not write settings, snapshots or budget-alert state. Always use temporary `TRACK_HOME` and
`TRACK_DATA` paths and stop any running Track instance before launching a render because the app is single-instance.
Do not automate real desktop clicks; use `TRACK_POINTER_FILE` and `TRACK_DIAG` for interaction checks. With
`TRACK_INSTANCE` set, renders and measurements run while your own Track keeps running.

For a reproducible Copilot Project comparison, `python scripts\demo-copilot-projects.py <empty-demo-home>`
creates only fabricated logs and a minimal metadata database. Set `TRACK_HOME` to that home, `TRACK_DATA` to a
separate temporary folder, `TRACK_INSTANCE` to a unique render name, and `TRACK_RENDER_TIME=2026-12-04T10:00:00Z`.
Run `--render-island <output-folder> --no-startup`; `island-8-log-activity.png` renders the actual activity
reader, grouping and island view model over those logs (the earlier images remain illustrative demos).
The scenario has a three-day-old coordinator, two concurrent child sessions, one runtime agent and an unrelated session.
The Project's timer is eight minutes, not three days or the sum of its workers' durations.
The [before](images/copilot-projects-before.png) and [after](images/copilot-projects-after.png) captures use
the same fixture and clock, with labels outside the rendered UI. These are fabricated reproductions, not live user sessions.

**Idle cost** (the gate for every release): Release build, real logs, own `TRACK_DATA` with the island off, popover
closed; settle, then sample `Get-Process` for 5 minutes. Targets: at most 0.5 % of one core and 60 MB working set,
also 60 s after Settings and Analytics were opened and closed. The numbers per release are in the plans.

Logos are simplified stand-in marks; see `src/Track.App/Assets/logos/README.md` to use official ones.
