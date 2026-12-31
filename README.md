<h1 align="center">LAG Codex</h1>

<p align="center">
  <strong>Codex 用量統計與工作日報 · 從專案追到每一段對話</strong><br>
  Track Codex usage by project and conversation. Export your daily work to Word.
</p>

<p align="center">
  <img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-176BCC?style=flat-square">
  <img alt="macOS Universal" src="https://img.shields.io/badge/macOS-Universal-293549?style=flat-square">
  <img alt="Local by default" src="https://img.shields.io/badge/Data-Local%20by%20default-008B76?style=flat-square">
  <img alt="MIT License" src="https://img.shields.io/badge/License-MIT-4354B9?style=flat-square">
</p>

<p align="center">
  <a href="https://github.com/saya-k/LAG-Codex-App/releases/latest/download/LAG-Codex-Setup.exe"><strong>下載 Windows 版 (.exe)</strong></a> &nbsp; · &nbsp;
  <a href="https://github.com/saya-k/LAG-Codex-App/releases/latest/download/LAG-Codex-macOS-universal.dmg"><strong>下載 Mac 版 (.dmg)</strong></a>
</p>

<p align="center">
  <a href="https://github.com/saya-k/LAG-Codex-App/releases/latest">版本說明與校驗碼</a> ·
  <a href="./docs/workday.zh-TW.md">使用指南</a> ·
  <a href="./README.en.md">English</a> ·
  <a href="https://github.com/saya-k/LAG-Codex-App/issues">回報問題</a>
</p>

<p align="center">工作版作者與維護者：<a href="https://github.com/saya-k"><strong>@saya-k</strong></a></p>

今天哪個專案用掉最多 Token？展開專案，就能看見每段對話各用了多少。下班前打開「工作日报」，核對成果、補上驗證結果，再匯出一份可以繼續編輯的 Word 文件。

> **使用 work.14 或更早的版本？** 請先退出 LAG Codex，使用上面的安裝包手動升級到 work.15 或更新版本。不用退出 Codex。

> 從 work.15 起，應用程式會直接從這個公開倉庫取得更新，不需要 GitHub 帳號。重裝 work.14 不會更換更新來源。

## 選擇你的版本

| 電腦 | 安裝方式 |
| :--- | :--- |
| [Windows x64](https://github.com/saya-k/LAG-Codex-App/releases/latest/download/LAG-Codex-Setup.exe) | 執行安裝程式。如果已裝舊版，先從系統匣退出工作版，不用退出 Codex。 |
| [Mac · Apple 晶片與 Intel](https://github.com/saya-k/LAG-Codex-App/releases/latest/download/LAG-Codex-macOS-universal.dmg) | 打開磁碟映像，將 **LAG Codex** 拖進「應用程式」，再從該處啟動。 |

> **目前提供公開測試版。** Windows 包未簽署；Mac 包為臨時簽署，尚未經 Apple 公證或 Mac 實機安裝驗證。請先核對[發布頁的 SHA256](https://github.com/saya-k/LAG-Codex-App/releases/latest)。若公司裝置限制安裝，請交由管理員審核。

> **Windows 統一用戶端 work.17（候選版，尚未發行）**：預設只在本機記錄工作。主動申請公司接入且經管理員核准後，才會同步用量與標題。更新檢查另行連線。尚未取得 SignPath Foundation 核准或簽章。詳見[隱私權政策](docs/workday-privacy.zh-TW.md)與 [Code signing policy](docs/workday-signing.zh-TW.md)。

## 在浮窗裡看什麼？

| 位置 | 可以查看或操作 |
| :--- | :--- |
| **今日** | 依用量排列專案與對話，直接顯示 Token 數，不換算金額。 |
| **迷你窗** | 雙擊左上角 Logo，只留每週剩餘額度、最近處理的對話和本輪耗時。再次雙擊或按 Esc 還原。 |
| **7 日 / 30 日** | 點日期固定當天用量，點別日切換，再點同一天或按 Esc 取消。 |
| **額度與模型** | 查看本機最近記錄的剩餘額度、重設時間、最常用的模型與思考強度。點選模型可看明細。 |
| **工作日報** | 按日期查閱工作、成果、驗證和下一步。可手動補充並匯出 `.docx`。 |

## 第一次使用

1. 在已使用 Codex 桌面版的電腦安裝工作版。**不用另裝 Pw-Ai、原版監視器或 Python**，也不用切換 API 或變更模型設定。
2. 開始一段 Codex 對話。浮窗從本機用量記錄歸集專案與對話標題，先列為「待确认」，不把用量當成已完成的成果。
3. 若需要詳細成果，到「设置 → 数据与日报 → 接入 Codex」確認一次，再開新對話。這會加上本機記錄規則和 Skill；可以撤銷，也可以不接入、自己填寫成果。

**Windows 標準安裝版（work.16 起）**：先開啟一次 LAG Codex。在「设置 → 常规」開啟「跟随 Codex」後，啟動 Microsoft Store 版 Codex 時會自動開啟 LAG Codex，關閉最後一個 Codex 視窗約 4–6 秒後退出。最小化不會退出。若只想隨 Codex 啟動，可另行關閉「登录时启动」。[查看排程、例外情況與 Mac 行為](docs/workday.zh-TW.md)

全新設定預設請求登入啟動、跟隨 Codex、關閉收至系統匣或選單列。可在「常规」調整。工作版不寄送郵件，也不將工作記錄上傳到 GitHub。

## 更新提醒

work.14 或更早版本需手動安裝 work.15 或更新版本一次。從 work.15 起，「设置 → 更新」顯示版本與 NEW 標記，可手動檢查或等待定期提醒。確認後下載、核對發行簽章與 SHA-256，再安裝並重啟 LAG Codex；普通更新可取消，已驗證的跨主版更新必須完成後才能繼續使用。檢查時不傳送對話或用量。更新沿用系統網路與代理設定。優先從固定網址讀取已簽署的清單，成功時不消耗 GitHub REST API 匿名查詢額度。下載前會檢查安裝位置與版本；Windows 可在確認是同一份安裝後修正過舊的版本登記。若檢查失敗，請留意提示中的階段代碼。詳見[更新說明](docs/workday.zh-TW.md)。

## 原始碼與授權

- [工作版原始碼與建置方式](client/workday/) · [更新紀錄](CHANGELOG.md) · [原團隊版 Hub 文件](docs/README.hub.zh-TW.md)
- **LAG Codex** 由 [saya-k](https://github.com/saya-k) 開發與維護，基於 [markku636 的 Open Token Monitor](https://github.com/markku636/open-token-monitor) 與 [Javis603 的 Token Monitor](https://github.com/Javis603/token-monitor) 客製。這是獨立專案，不是 OpenAI 官方產品。
- [MIT 授權](LICENSE) · [第三方授權與原作者聲明](THIRD_PARTY_NOTICES.md)
