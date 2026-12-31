# LAG Codex · 工作版建置與使用

工作版作者與維護者：[saya-k](https://github.com/saya-k) · [下載 Windows 或 Mac 版](https://github.com/saya-k/LAG-Codex-App/releases/latest)

此分支以 markku636/open-token-monitor 的 Electron 用戶端為基礎。保留原始用戶端、Hub、Tauri、文件和授權條款。工作版程式碼在 client/workday；建置時僅修改暫存副本。提供 Windows x64、macOS 通用測試版，不是官方發行版。

## 使用

- 浮窗上方選擇「今日」「7日」「30日」。今日按專案和對話列出 Token，子工作合併到主對話；只有一個對話的專案只顯示一次數字。可展開或收合專案，浮窗可見時約每 15 秒更新。
- 原版首頁的額度列顯示 Codex 最近回報的剩餘額度和重設時間；模型列顯示所選期間用量最多的模型及最常用的思考強度，按列或右側分支圖示進入原版明細。7 日、30 日另有活動和趨勢。詳見[用量說明](../../docs/workday.zh-TW.md)。
- 浮窗、系統匣、日報和 Windows 程式統一使用本機圖示，不顯示金額和移入時的速率提示。

## 啟動與退出

Windows 標準安裝版自 work.16 起，安裝或升級後請先開啟一次 LAG Codex。「设置 → 常规 → 跟随 Codex」會依現有設定為目前使用者登記或移除一項可見的排程工作，與「登录时启动」互不影響。開啟 Microsoft Store 版 Codex 桌面程式時自動啟動，已執行時不重複開啟。關閉最後一個 Codex 視窗約 4–6 秒後正常退出；最小化不退出。更新中、日報未關閉或視窗狀態不明時暫緩退出。

Windows 無法登記排程時、免安裝版和 macOS 均沿用原本的跟隨方式：工作版需先執行，隨 Codex 隱藏或顯示。詳見[設定與新裝置](../../docs/workday.zh-TW.md)。

## 工作日報

- 按浮窗左下角「工作日报」直接閱讀當日摘要、各專案的成果、驗證與下一步。今天沒有紀錄時，優先顯示最近一份日報。
- 七日日期列與點開日期後的月曆，依每日不同工作編號的數量顯示色階。無紀錄的日期為暗色，不能選取；左右箭頭會跳過這些日期。這與浮窗按 Token 數量著色的活動圖不同。
- 右下角「导出 Word」將畫面對應日期的資料儲存為可編輯的 .docx。匯出不需安裝 Word，也不需設定收件人。日報沒有寄信功能。若已開啟超過 30 分鐘，請先重新整理。檔案含工作內容，請妥善保存。
- 內建 Pw-Ai 格式的結構化 Codex 工作紀錄，以 UTC+8 切日。工作版透過 node:sqlite 管理 workday.sqlite3，內含活動、手動與 Skill 三種來源，並唯讀相容舊版 PW_AI_HOME/monitor.sqlite3。設定儲存於同一目錄的 workday-options.json。Windows 優先使用 D 盤 CodexData 下的 OpenTokenMonitorWork，無此資料根目錄時使用目前使用者的應用程式資料目錄。
- 新裝置無需安裝 Pw-Ai 或常駐服務。接入與撤銷詳細紀錄須由使用者確認；只追加有標記的 AGENTS.md 規則及自己的 Skill，不取代其他規則。新設定預設啟用登入時啟動、跟隨 Codex 及關閉收至系統匣；既有設定和系統拒絕優先。上游 Hub、Discord 和連線查詢額度仍停用。Windows work.17 候選版另有選用的公司統計功能，預設不傳送工作資料，僅在本人申請、管理員批准並領取憑據後才傳送用量與標題。請參閱[隱私權政策](../../docs/workday-privacy.zh-TW.md)。

## 更新

work.14 及以前請先手動安裝 work.15 或更新版本一次。從 work.15 起可在「设置 → 更新」檢查公開倉庫的更新。工作版優先驗證固定網址的簽章清單，在下載前核對安裝位置及版本；Windows 可修復已確認歸屬的舊版本登記，失敗時顯示階段代碼。更新程式以獨立的記憶體工作階段檢查與下載更新，沿用系統代理，不使用浮窗的網路工作階段，見[迷你窗與更新](../../docs/workday.zh-TW.md)。

## Windows 建置

需要 Node 24（支援 node:sqlite、Zstd）、npm、PowerShell 7 以及已安裝的公開版 Open Token Monitor 0.63.1-corp.3。原安裝僅提供 Electron 執行環境及發行版相依套件，介面和採集邏輯從儲存庫原始碼建置。在本目錄執行：

```powershell
npm ci --ignore-scripts
npm test
node stage.cjs '<原版安裝目錄>' .\portable '<私有圖示目錄>'
.\pack\fetch.ps1
.\pack\build.ps1
```

私有圖示目錄放在儲存庫外，提供同一圖形的 final.png（正方形透明 RGBA）和 LAG.ico（多尺寸）。免安裝版輸出目錄必須是新目錄。建置會一併封裝 docx 的 CommonJS 模組與授權檔。輸出 pack/LAG-Codex-Setup.exe，未簽署。安裝程式為目前使用者單獨安裝；退出工作版後可更新已登記的 0.63.1-work.1 至 work.16，無需退出 Codex。不要將圖示、建置產物或執行時期相依套件提交至原始碼儲存庫。上游匯入時已移除 Antigravity 模組內嵌的兩項 Google OAuth 值，該模組不屬於工作版的啟用範圍。

## macOS 通用測試版建置

在 macOS 安裝 Xcode 命令列工具、Node 24 和 npm。本目錄執行 npm ci --ignore-scripts，再執行：

    node pack/mac.cjs <全新暫存目錄> <儲存庫外的透明圖示.png>

請使用 1024 × 1024 RGBA 圖示。工具與兩個架構的相依套件由上游 lockfile 暫存副本取得，不在原始碼目錄安裝。electron-builder 建置通用外殼，套用與 Windows 同一組介面和本機紀錄。檢查 Intel / Apple 晶片程式、簽署並驗證，最後產生 LAG-Codex-macOS-universal.dmg。只有 ad hoc 簽署，無 Developer ID 或 Apple 公證。先拖到「應用程式」再啟動。

GitHub 測試工作流程：在 feature/codex-workday 上推送帶有 Build-Workday-Mac: yes 訊息的提交，或手動選擇 Mac 執行器。圖示固定取自本公開倉庫的 work.14 發行版；先核對安裝程式與圖示的 SHA256，不執行 Windows 軟體。GitHub 託管的 Mac 會掛載磁碟映像、複製並驗證應用程式、檢查原包啟動，再以獨立副本模擬登入項並檢查首啟、圖示、署名與日報。建置產物僅供人工驗收；即使映像驗證成功，仍須另看啟動測試結果。

若要重測已發行的 DMG，請在 Actions → Workday Mac test build → Run workflow 選取與該發行版對應的程式碼，填入 SHA256SUMS.txt 的 DMG 雜湊值（64 位小寫，僅數值）。此模式只下載同版已發行的安裝程式並核對雜湊，不重建或上傳。留空則照常建置。測試不涵蓋網路下載隔離、Apple 公證及使用者電腦的登入項授權。
