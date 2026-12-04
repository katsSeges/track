# Unreleased

- Add the Windows x64 `track-tray` npm launcher: downloads the matching self-contained release on first
  run, verifies SHA-256 and keeps it in a separate versioned cache. No postinstall script.
- Notify about new releases at startup and daily, once per version. npm installations show the npm
  update command; installer users get the release download link. Updates are never downloaded or
  applied automatically. Checks can be disabled in General settings.
- Publish the launcher after the GitHub release using npm trusted publishing and provenance.
  A maintainer must first bootstrap the npm package and configure its trusted publisher.
