# 功能異動紀錄

hub 與 Electron 用戶端打包（`X.Y.Z-corp.N`）的功能異動，新的在上面。Rust 用戶端的異動見 [tauri/CHANGELOG.md](tauri/CHANGELOG.md)，上游本身的異動見[上游 repo](https://github.com/Javis603/token-monitor/releases)。

- 功能異動一律寫在「未發行」底下。
- 發行時，`npm run build:image` 會把「未發行」改成那一版的 tag 與日期，例如 `## corp/v0.63.1-corp.1（2026-10-01）`，在上面開一個新的「未發行」，並把這一段寫進 `docs/releases/<版本>.md`（[packaging.zh-TW.md](docs/packaging.zh-TW.md)）。
- `corp/v<版本>` tag 就是那一版的原始碼。

## 未發行

- Windows 統一用戶端 work.17 候選版預設在本機記錄工作，需主動申請並經管理員核准才同步公司用量與標題。新增[隱私權政策](docs/workday-privacy.zh-TW.md)及 [Code signing policy 草案](docs/workday-signing.zh-TW.md)；尚未提交 SignPath 申請，未獲簽。

- [LAG Codex 工作版 work.16](docs/workday.zh-TW.md) 在 Windows 標準安裝版加入自動啟動與退出。開啟「跟随 Codex」後，工作版會透過目前使用者的排程工作隨 Microsoft Store 版 Codex 啟動，關閉最後一個視窗後正常退出；最小化不會退出。

- [LAG Codex 工作版 work.15](docs/workday.zh-TW.md) 改從公開倉庫 LAG-Codex-App 檢查、下載與驗證更新，保留原有簽章信任與安裝識別。work.14 及以前版本須先手動升級一次；Mac 建置改用公開倉庫的固定圖示來源。

- [LAG Codex 工作版 work.14](docs/workday.zh-TW.md) 優先從固定網址取得簽章清單，減少 GitHub 匿名 API 請求。Windows 在使用者確認更新後，核對同一份安裝的檔案與登記，僅修正可辨識且落後的版本號，通過複核才下載。

- [LAG Codex 工作版 work.13](docs/workday.zh-TW.md) 下載前先核對安裝目錄與版本，修正把多種檢查失敗誤報為目錄不可寫的問題。Windows 會重查暫時不一致的安裝登記；更新失敗時顯示階段代碼。macOS 發行流程改為在兩種架構上測試同一份 DMG。

- [LAG Codex 工作版 work.12](docs/workday.zh-TW.md) 更新檢查和下載使用系統網路及代理設定，改善 GitHub 附件連線逾時。區分限流、連線與簽章錯誤；保留下載來源、簽章與檔案完整性檢查。

- [LAG Codex 工作版 work.11](docs/workday.zh-TW.md) 修正 Windows 迷你窗四角漏底。「更新」獨立顯示版本、NEW 和更新說明，支援手動檢查、取消下載、確認後驗簽安裝與重啟，並在已確認跨主版本時要求更新。

- [LAG Codex 工作版](docs/workday.zh-TW.md)新增雙擊 Logo 切換迷你窗，以及可關閉的 GitHub 新版本提醒。修正日報連續點選日期時後一次點擊被丟棄、無紀錄時無法返回今日、活動圖更新後選取被重設的問題。

- [LAG Codex 工作版](docs/workday.zh-TW.md)統一 Windows 安裝程式、捷徑、Mac 應用程式、浮窗與工作日報的名稱、圖示和工作版署名。保留原本的資料目錄；Windows 升級只調整已確認且未被修改的舊版接入路徑。

- [LAG Codex](README.md) 首頁改為工作版安裝指南，提供 Windows 與 macOS 下載入口；原團隊版說明移至 [Hub 文件](docs/README.hub.zh-TW.md)。後續工作版封裝使用 saya-k 的作者、發行者及專案網址，保留原有授權聲明。
- [Codex 工作版](docs/workday.zh-TW.md)新增 macOS 通用測試版。新設定預設啟用登入啟動、跟隨 Codex 和關閉收至系統匣；尊重既有設定與系統核准狀態，沒有使用紀錄時也能看到本機接入指引。
- [Codex 工作版](docs/workday.zh-TW.md)沿用五組原生摺疊設定，加入本機活動、手動工作紀錄與可選的 Codex 詳細紀錄接入。新裝置不需另外安裝 Pw-Ai，舊資料庫維持唯讀。
- [Codex 工作版](docs/workday.zh-TW.md)沿用原版額度、模型排行和明細頁。首頁顯示本機最近的剩餘額度與重設時間，以及選定期間內用量最高的模型和最常用的思考強度。
- [Codex 工作版](docs/workday.zh-TW.md)直接開啟工作日報，改為匯出本機 Word 文件，移除郵件預覽與寄送功能。日期列及月曆僅點亮有工作紀錄的日期。
- [Codex 工作版](docs/workday.zh-TW.md)在原生浮窗依專案、對話列出今日用量，切換 7 日或 30 日才顯示該期間的活動及趨勢。工作日報移到左下角；工作版圖示從封裝端載入，僅計算本機 Codex。
- 管理後台的單位排行同分時，依名稱、識別碼使用固定英文定序，避免同一份排行因瀏覽器語系而改變（[說明](docs/hub.zh-TW.md)）。
- `/install`：`TOKEN_MONITOR_CLIENT_DOWNLOAD_URL` 是 GitHub 的 Releases 頁時，頁面改說要填一次 hub 的網址與金鑰，並多一段「連上公司的 hub」，列出這台 hub 的網址（[hub.zh-TW.md](docs/hub.zh-TW.md)「設定」）。
- 組織名單不再需要人事公告（[hub.zh-TW.md](docs/hub.zh-TW.md)「組織與裝置歸屬」）：
  - 管理頁的「匯入人事公告」改成「組織名單」：輸入公司代碼後直接在網頁上編輯（新增、刪除、從 Excel 貼上多列），預覽差異後儲存。
  - 「下載 Excel」：那家公司目前的名單，新公司是空白範本，欄位是員工編號、姓名、Email、部門；填好拖回來匯入。檔名開頭不是公司代碼時，用輸入的公司。
  - 匯入讀得懂中文表頭（員工編號、姓名、Email、部門、團隊）與單一的「姓名」欄；人事公告照舊能匯入。
  - 新路由：`GET /api/admin/org/roster`、`POST /api/admin/org/roster[/preview]`、`GET /api/admin/org/roster.xlsx`，都只限管理員。
- Dashboard 的組織只分兩級：公司 → 部門（[hub.zh-TW.md](docs/hub.zh-TW.md)「組織與裝置歸屬」）。
  - 篩選列只剩公司與部門，比較的層級只有公司與部門；團隊算在所屬部門，BU 不顯示。舊網址的 `bu=`、`team=` 不再作用。
  - 人、裝置與帳號的單位顯示成「公司 / 部門」；部門清單、匯入預覽與 email 歸類也只列公司與部門，email 只能歸到部門（之前歸到團隊的規則照常有效）。
  - 資料不變：匯入仍讀 BU 與團隊欄，資料庫照舊存四層。`GET /api/custom/usage` 與 `usage/analysis` 預設只比公司與部門、單位路徑不含 BU，`level=bu|team` 仍可指定；組織樹、員工清單與 `reports:read` 的報表不變。
- README 預設改成繁體中文（`README.md`），英文版移到 `README.en.md`，截圖更新為兩級組織。
- 用戶端改從 GitHub 發行與更新（[client-build.zh-TW.md](docs/client-build.zh-TW.md)「從 GitHub 發行」）：
  - 推 `client-v*` tag 到 GitHub，`.github/workflows/client-release.yml` 跑 verify、打包 Windows、macOS、Linux，並建立 GitHub Release。
  - repo 是公開的，所以這些安裝檔不帶 hub URL 與金鑰（新設定 `TM_CLIENT_NO_HUB=1`），使用者在「多裝置同步」自己填。
  - 新設定 `TM_CLIENT_UPDATE_GITHUB_REPO=owner/repo`：app 從那個 repo 最新的 Release 更新。只能搭配 `TM_CLIENT_NO_HUB=1`，帶著金鑰時打包會失敗。
  - GitLab 的發行與更新方式不變。
- 首次開源（2026-10-03）：一個 monorepo 包含三部分。
  - hub overlay：PostgreSQL、組織資料、dashboard、報表 API 與部署腳本，見 [docs/hub.zh-TW.md](docs/hub.zh-TW.md)。
  - Electron 用戶端打包：見 [docs/client-build.zh-TW.md](docs/client-build.zh-TW.md)。
  - Rust/Tauri 用戶端：見 [tauri/](tauri/README.md)。
- 上游 Javis603/token-monitor 以 git subtree 放在 `upstream/`，目前是 `v0.63.1`，直接從 GitHub 拉，不需要鏡像。
- 升級上游：
  - `npm run upstream:status` 比對目前版本與上游最新版。
  - `npm run upstream:update -- <next|vX.Y.Z|latest>` 拉新版並跑 verify。`next` 一版一版升，跳過中間的版本要加 `--allow-skip`；verify 沒過時結束代碼是 3。
  - `npm run upstream:impact` 依 `upstream-touchpoints.json`、overlay 的 `upstream('…')` 與 `tauri/` 的註解，列出要檢查的檔案，以及上游新增或移除的 hub 路由與 `TOKEN_MONITOR_*` 設定。
  - `npm run smoke:hub` 起一個驗證用的丟棄式 hub：PGlite、測試金鑰與假資料，不需要 Docker。
  - 流程寫在 [docs/upstream-upgrade.zh-TW.md](docs/upstream-upgrade.zh-TW.md)、[AGENTS.md](AGENTS.md)「升級上游」，以及 Claude Code 的 `/upstream-update` skill。
  - GitHub Actions 每週檢查上游，有新版就開 PR。
- Dashboard（[hub.zh-TW.md](docs/hub.zh-TW.md)「Dashboard」）：
  - 繁體中文與英文，依瀏覽器語言，標題列可以切換，`?lang=en`、`?lang=zh-TW` 直接指定；和 `/install` 共用同一個選擇。
  - 「總覽」：同時列出 Token 與等值成本的每日趨勢、模型分布與員工用量。「指標」切換移到「趨勢」的標題列，只換趨勢的圖與表格。
  - 「帳號排行」取代帳號比較，不用登入也看得到：每個 AI 帳號依 Token 排名，跟著篩選列走。
  - 員工用量的「沒有對應到員工」可以點開，整頁只算當天沒有算給任何員工的用量（API `unowned=1`）。
  - 活躍裝置明細與 AI 工具額度裡的主機名稱可以點，捲到下方「裝置」並展開那一台；活躍裝置明細拿掉「使用者」欄。
  - 帳號與裝置跟著整個篩選列（期間、其他、沒有對應到員工、員工、工具），不只跟著單位。
  - AI 工具額度：每家供應商各自排序，再按一次反過來；拿掉「重置時間」排序；沒花錢的 Usage credits 帳單週期不列。
  - live／stale 的說明改成馬上出現的提示框；拿掉「比較」選單與「本期」按鈕，一律和上一期比；左上角的標題回到預設畫面。
- 管理移到獨立的一頁 `/admin`，有可以收合的左側列，依組織資料、對外整合與系統維護分組。
- 安裝說明頁 `/install`：繁體中文與英文；Windows 與 macOS 分頁改成圖解教學，每一步旁邊用 HTML／CSS 畫出那個視窗（不是截圖）。
- 報表 API 多了 scope `analytics:read`：組織樹、員工清單（只有英文名）、AI 帳號的額度視窗與用量分析；英文說明 `/llms.txt`、`/llms-full.txt` 與 OpenAPI 3.1（`/api/reports/v1/openapi.json`），見 [reports-api.zh-TW.md](docs/reports-api.zh-TW.md)。
- PostgreSQL 可以開給其他電腦直接連線：`POSTGRES_HOST_BIND=0.0.0.0`，搭配 `deploy/postgres-lan-firewall.sh` 限制來源網段（[postgres.zh-TW.md](docs/postgres.zh-TW.md)「從其他電腦連線」）。
- 公司版用戶端（[client-build.zh-TW.md](docs/client-build.zh-TW.md)）：
  - widget 只顯示這台電腦的用量（`TM_CLIENT_OWN_DEVICE_ONLY`，預設開），上傳不變。
  - 開機自動啟動時把 widget 縮到工作列（`TM_CLIENT_START_MINIMIZED`）；每台電腦第一次開啟時打開「保持在工作列上方」；系統匣與選單列預設只顯示圖示。
  - macOS 也從 GitLab Release 自動更新，不需要 Apple 憑證（`packaging/macAfterSign.js` 重新做 ad-hoc 簽章）。
  - Release 說明改成中英文，安裝步驟連到 hub 的 `/install`。
  - electron-builder 遇到網路錯誤時等一下再試；GitLab 的發行與部署上傳、下載遇到網路短暫中斷也會重試。
- `corp/v*` tag 沒設成 protected 時，tag pipeline 的 `verify` 直接失敗並說明原因，不再卡在 pending。
- 用戶端不附 logo：沒有 `client/assets/`、`client/build/icon-win.ico`、`client/electron/title-logo.png` 時沿用上游的圖示，要換自己的 logo 見 [client/README.md](client/README.md)。
