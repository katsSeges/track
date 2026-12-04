<h1 align="center">Track</h1>

<p align="center">
  <b>See what Claude Code, Codex, Copilot, Gemini CLI, OpenCode, Cline and Roo Code are doing, and what they cost, right from your Windows tray.</b>
</p>

<p align="center">
  <a href="https://github.com/katsSeges/track/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/katsSeges/track?label=download&color=E08560"></a>
  <a href="https://github.com/katsSeges/track/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/katsSeges/track/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Windows 10/11" src="https://img.shields.io/badge/Windows-10%20%7C%2011-4C9BFF">
  <img alt="Coverage 100%" src="https://img.shields.io/badge/core%20coverage-100%25-3CCF62">
</p>

<p align="center">
  <img src="docs/images/hero.png" alt="Track's tray popover in light and dark with usage charts, and the top island listing agents and their sub-agents" width="100%">
</p>

<p align="center">
  <a href="https://github.com/katsSeges/track/releases/latest"><b>Download for Windows</b></a> · no .NET install needed
</p>

## What it does

- **Who is working.** Provider marks in your tray light up while an agent works. Providers with recent usage or live activity appear automatically; you can also turn providers on or off in Settings.
- **What it costs.** Tokens and an estimated price for today, this week and this month, with adaptive charts for enabled providers.
- **Long tasks at a glance.** A small black island at the top of the screen shows each running agent, its timer, and the sub-agents it started.
- **Copilot Projects together.** Coordinated workspace and chat sessions appear under their Project, with runtime sub-agents nested beneath the session that started them. Independent and detached sessions stay separate.
- **More agents.** Gemini CLI, OpenCode, Cline and Roo Code too; Ollama shows what it is running. Each one is Auto, On or Off in Settings.
- **More detail.** Analytics shows 7, 30 or 90 days (or your own range) per provider, with models, sessions, your busiest hours and a CSV export.

<table>
  <tr>
    <td align="center" width="50%"><img src="docs/images/island.png" alt="The island: an agent starts, a second joins, it opens to show sub-agents and usage, then work finishes" width="100%"><br><sub>The island while agents work</sub></td>
    <td align="center" width="50%"><img src="docs/images/subagents.png" alt="Opened island: Claude Code with three running sub-agents and one finished, Copilot with a QA sub-agent" width="100%"><br><sub>Sub-agents under their agent</sub></td>
  </tr>
</table>

## Install

Download `Track-<version>-win-x64-setup.exe` from [Releases](https://github.com/katsSeges/track/releases/latest) and run it.
No admin rights or .NET needed. Track starts right away and with Windows (turn that off in the tray menu).

**npm alternative** (Windows x64, Node.js 20+; available after the package's first publish):

```powershell
npm install -g track-tray
track-tray
```

The first launch downloads the matching release and checks its SHA-256; later launches use a separate
`%LOCALAPPDATA%\TrackNpm` cache. No postinstall script is needed. Quit any other Track installation before
switching: only one copy runs at a time. See [npm details and uninstall instructions](npm/README.md).

New builds check GitHub for updates at startup and daily, notifying once per new version; they **never
download an update or restart automatically**. Disable this in **Settings > General > Check for updates**.
The tray's **Releases / update instructions** item opens the download page. For npm installs, quit Track,
run `npm i -g track-tray@latest`, then `track-tray`. Installer users run the newer Setup EXE.

<details>
<summary><b>Upgrade, uninstall, ZIP</b></summary>

- **Upgrade:** run the newer installer. Close Track first if Setup asks.
- **Uninstall:** Windows **Settings > Apps > Installed apps**. Your settings and usage data are kept.
- **ZIP instead:** unzip `Track-<version>-win-x64.zip` and run `powershell -ExecutionPolicy Bypass -File scripts\install.ps1`
  (`scripts\uninstall.ps1` removes it).
- The installer isn't code-signed, so SmartScreen may warn: choose **More info > Run anyway**.
- npm downloads normally lack Mark-of-the-Web and therefore do not normally show that SmartScreen prompt.
  The binary is still **unsigned**; absence of a prompt is not proof of trust.
- **Check a download** (releases after v1.4.0) with the [GitHub CLI](https://cli.github.com/):
  `gh attestation verify Track-<version>-win-x64-setup.exe --repo katsSeges/track`. It proves the file was built
  by this repository's release workflow from the tagged source. It also works for the ZIP and for `Track.exe`.

</details>

## Private by design

Track reads provider logs locally. It does not upload your usage. It downloads the public LiteLLM price list daily
for cost estimates and, unless disabled, checks public GitHub release metadata for updates (no usage data sent).
The npm launcher also downloads the matching release on first use of each package version.
If you explicitly enable Ollama, Track checks its status only through the local
`127.0.0.1:11434/api/ps` endpoint; Ollama is status-only and has no token accounting.

| Agent | Logs |
|---|---|
| Claude Code | `%USERPROFILE%\.claude\projects` |
| Codex | `%USERPROFILE%\.codex\sessions` |
| GitHub Copilot | `%USERPROFILE%\.copilot\session-state` |
| Gemini CLI | `%USERPROFILE%\.gemini\tmp` |
| OpenCode | `%USERPROFILE%\.local\share\opencode\opencode.db` (or `XDG_DATA_HOME` / `OPENCODE_DB`) |
| Cline | `%APPDATA%\Code\User\globalStorage\saoudrizwan.claude-dev\tasks` |
| Roo Code | `%APPDATA%\Code\User\globalStorage\RooVeterinaryInc.roo-cline\tasks` |
| Ollama | No logs; optional local running/loaded-model status only |

<details>
<summary><b>Tips</b></summary>

- Left-click the tray icon for the popover. Hover a tool to see its models.
- Click a provider row (or press Enter while it is focused) to open its detected chat app. Override the app per provider in Settings.
- Open Settings from the tray menu or the popover gear: theme, notifications (off until you turn them on), a keyboard shortcut for the popover, and each provider's colors and chat app.
- Set a spend or token limit per day or month under **Alerts** (`120k` and `1.5M` work); you get one notification per limit.
- Click a bar in a chart to see just that hour or day; click it again to go back. The **−** next to the chart hides it.
- Open **Analytics** from the tray menu or the popover's footer. A session counts in full when any of it falls in the range.
- Click the island to open it: **Now** lists the agents and sub-agents, **Usage** has the charts.
- The **–** button on the island tucks it away while agents keep working. Rest the mouse on the top edge to peek.
- When an agent finishes, the island says "done"; when Copilot asks you something, it says "needs you".

Copilot Project groups show **task wall time**, not the Project's age or the sum of concurrent workers.
The timer starts at the earliest currently observed task and keeps that start until the group goes idle;
an idle coordinator does not stop delegated work's clock. This is elapsed time, not accumulated labor or CPU time,
and includes pauses while another member is still working. If no prompt was observed, Track starts from the first
observed active log write, not the conversation's creation date. Ordinary sessions still show their conversation age
separately. Grouping reads only coordination IDs and display names from the desktop app's local `.copilot\data.db`;
missing metadata leaves CLI sessions separate. An unavailable or unsupported database is traced and retried on refresh.

</details>

<details>
<summary><b>About the prices</b></summary>

Prices are API-equivalent estimates from LiteLLM's public list prices, not your bill: Claude, ChatGPT and
Copilot subscriptions are not charged per token. Models without a public price count their tokens but show `$—`.
Analytics is limited to 90 days. Session totals and observed spans cover the full session; they are not prorated to
the selected range, and older per-session history already pruned by Track 1.1 cannot be reconstructed.

</details>

## Development

Build, test, release and verification switches are in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

<sub>Screenshots use made-up demo data.</sub>
