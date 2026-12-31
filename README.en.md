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

> **On work.14 or earlier?** Quit LAG Codex and install work.15 or newer once using the links above. You can leave Codex running.

> From work.15 onward, in-app updates use this public repository without a GitHub login. Reinstalling work.14 will not switch update channels.

## Install and try it

1. Choose one installer above for a computer that runs Codex Desktop. On Windows, quit the previous work edition from the tray before upgrading. On Mac, drag **LAG Codex** into **Applications** before launching it. The universal app contains both Apple silicon and Intel executables.
2. Open LAG Codex once, then open Codex. The widget uses local records, without requiring an API key, a separate Pw-Ai installation or changes to your model selection. New profiles request login launch, follow Codex and minimize to the tray or menu bar when closed.
3. Project and conversation activity starts as **pending**. To record detailed outcomes, choose **设置 → 数据与日报 → 接入 Codex**, confirm the local rule and skill, then open a new conversation. You can remove this integration or enter work manually. This edition does not email or upload your records.

**Windows standard install (work.16 onward):** Enable **设置 → 常规 → 跟随 Codex** to start LAG Codex when you launch the Microsoft Store version of Codex Desktop. Closing the last Codex window normally exits LAG Codex after 4–6 seconds. Minimizing it does not. This uses a visible per-user scheduled task, independent of the login setting. If registration fails, LAG Codex follows by hiding and showing the running widget, as it does on Mac and in the Windows portable build.

**Public test build:** the Windows installer is unsigned. The Mac app is ad hoc signed, not notarized, and has not been installed on a physical Mac for testing. Check the published SHA256 values before installation.

[Work edition source](client/workday/) · [Issues](https://github.com/saya-k/LAG-Codex-App/issues) · [Original team hub documentation](docs/README.hub.en.md)

## Mini view and updates

Double-click the logo to see just the remaining weekly quota, the most recently active conversation and elapsed time for its current or last turn. Double-click again or press Esc to restore the window. Click an activity date to pin its token count. Click again to clear.

On work.14 or earlier, install work.15 or newer manually once. From work.15 onward, the app checks a signed manifest at a fixed URL first. Successful direct checks do not use the anonymous GitHub REST API quota. Before downloading, Windows can repair an outdated version entry after verifying the installation path, executables and uninstall record. Unrecognized or newer entries stop the update. Update checks and downloads use system proxy settings. Settings → Updates shows the installed version, release notes and a manual check. After confirmation, LAG Codex downloads the package, verifies its publisher-signed manifest and digest, installs it and restarts. Optional releases can be cancelled. A verified major upgrade must be installed to continue. No work data is sent to GitHub.

## Credits

LAG Codex is developed and maintained by [saya-k](https://github.com/saya-k). It is based on [Open Token Monitor by markku636](https://github.com/markku636/open-token-monitor) and [Token Monitor by Javis603](https://github.com/Javis603/token-monitor). It is not an official OpenAI product.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
