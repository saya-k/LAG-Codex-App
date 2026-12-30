<h1 align="center">LAG Codex</h1>

<p align="center">
  <strong>Local Codex usage and daily work reports for Windows and macOS</strong><br>
  Work edition by <a href="https://github.com/saya-k">@saya-k</a>
</p>

<p align="center">
  <a href="https://github.com/saya-k/LAG-Codex-App/releases/latest/download/LAG-Codex-Setup.exe"><strong>Windows x64 (.exe)</strong></a> ·
  <a href="https://github.com/saya-k/LAG-Codex-App/releases/latest/download/LAG-Codex-macOS-universal.dmg"><strong>Mac Universal (.dmg)</strong></a> ·
  <a href="https://github.com/saya-k/LAG-Codex-App/releases/latest">Release notes and checksums</a> ·
  <a href="README.md">繁體中文</a>
</p>

Find the project or conversation that used the most tokens today, check your last recorded quota and reset time, or compare models and reasoning effort. For longer trends, switch to the 7-day or 30-day view. Review your daily work and export an editable Word report.

This repository hosts the desktop source and installers. In-app updates and [earlier releases](https://github.com/saya-k/LAG-Codex/releases) remain on the original channel. Existing installations need no changes.

If the links above are unavailable, get the latest build from the original channel: [Windows](https://github.com/saya-k/LAG-Codex/releases/latest/download/LAG-Codex-Setup.exe) · [macOS](https://github.com/saya-k/LAG-Codex/releases/latest/download/LAG-Codex-macOS-universal.dmg)

## Install and try it

1. Choose one installer above for a computer that runs Codex Desktop. On Windows, quit the previous work edition from the tray before upgrading. On Mac, drag **LAG Codex** into **Applications** before launching it. The universal app contains both Apple silicon and Intel executables.
2. Open Codex. The widget uses local records, without requiring an API key, a separate Pw-Ai installation or changes to your model selection. New profiles request login launch, follow Codex and minimize to the tray or menu bar when closed.
3. Project and conversation activity starts as **pending**. To record detailed outcomes, choose **设置 → 数据与日报 → 接入 Codex**, confirm the local rule and skill, then open a new conversation. You can remove this integration or enter work manually. This edition does not email or upload your records.

**Public test build:** the Windows installer is unsigned. The Mac app is ad hoc signed, not notarized, and has not been installed on a physical Mac for testing. Check the published SHA256 values before installation.

[Work edition source](client/workday/) · [Issues](https://github.com/saya-k/LAG-Codex-App/issues) · [Original team hub documentation](docs/README.hub.en.md)

## Mini view and updates

Double-click the logo to see just the remaining weekly quota, the most recently active conversation and elapsed time for its current or last turn. Double-click again or press Esc to restore the window. Click an activity date to pin its token count. Click again to clear.

Work.14 checks a signed manifest at a fixed URL first. Successful direct checks do not use the anonymous GitHub REST API quota. Before downloading, Windows can repair an outdated version entry after verifying the installation path, executables and uninstall record. Unrecognized or newer entries stop the update. Update checks and downloads use system proxy settings. Install manually once if using work.9 or earlier, or if work.10/11 cannot reach GitHub. Settings → Updates shows the installed version, release notes and a manual check. After confirmation, LAG Codex downloads the package, verifies its publisher-signed manifest and digest, installs it and restarts. Optional releases can be cancelled. A verified major upgrade must be installed to continue. No work data is sent to GitHub.

## Credits

LAG Codex is developed and maintained by [saya-k](https://github.com/saya-k). It is based on [Open Token Monitor by markku636](https://github.com/markku636/open-token-monitor) and [Token Monitor by Javis603](https://github.com/Javis603/token-monitor). It is not an official OpenAI product.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
