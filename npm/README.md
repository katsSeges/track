# Track tray

Windows 10/11 **x64**, Node.js 20 or newer. No .NET runtime or administrator rights needed.

```powershell
npm install -g track-tray
track-tray
```

The first launch downloads the matching GitHub release ZIP, verifies its published SHA-256, and
atomically caches the self-contained app under `%LOCALAPPDATA%\TrackNpm\<version>`.
There is no postinstall script and no runtime npm dependency. An offline first launch fails clearly;
an already cached version works offline.

`track-tray` prints what it is doing, then returns to the prompt while Track keeps running:

```text
Downloading Track v1.4.4 (59.8 MB)...
  100% (59.8 MB of 59.8 MB)
Verifying SHA-256 checksum...
Extracting...
Track v1.4.4 is running in the system tray (check the ^ overflow).
```

Later launches use the cache and print only the last line. If Track is already running (from npm or
the Setup installer), it says so and doesn't start a second copy. Track has no window: look for its
icon in the notification area, or in the **^** overflow next to the clock.

Track checks for updates at startup and daily, notifying once per version. It never automatically
downloads an update or restarts. Disable checks in **Settings > General > Check for updates**.
To update, quit Track from its tray menu, then run:

```powershell
npm install -g track-tray@latest
track-tray
```

Start with Windows uses this Node launcher, so the next sign-in uses the installed npm version.
Keep Node and the global npm package installed while that option is enabled. If another installation
of Track is running, quit it before switching to npm; all installations share the single-instance lock.

To uninstall, turn off **Start with Windows**, quit Track, run `npm uninstall -g track-tray`,
then optionally remove `%LOCALAPPDATA%\TrackNpm`. Settings and usage stay in `%LOCALAPPDATA%\Track`.
Old version caches are retained so a running app is never overwritten.

[Releases and manual downloads](https://github.com/katsSeges/track/releases/latest).
The binary is **not code-signed**. npm downloads ordinarily lack Windows Mark-of-the-Web, so they
do not normally trigger the SmartScreen prompt; this does not establish trust or signing.
The SHA-256 checks integrity against the release checksum, not independent publisher identity.
