# Code signing policy｜LAG Codex 程式碼簽署政策草案

**Windows 統一用戶端 work.17 是候選版。尚未取得 SignPath Foundation 核准或簽章。** 本頁列出擬採用的流程與待確認事項，不是資格證明、贊助聲明或發行公告。

## 如何判讀目前的下載

目前公開測試版的 Windows 安裝包未經 Windows Authenticode 簽署。專案更新程式驗證發行清單簽章與 SHA-256；這能協助辨識檔案來源與完整性，**不能取代 Windows 發行者簽章**。請以[發行頁](https://github.com/saya-k/LAG-Codex-App/releases)對應版本的校驗碼與檔案內容為準。若來源不符或作業系統阻擋安裝，請停止並向維護者或裝置管理員確認。

## 建置狀態

本專案以 GitHub Actions 驗證程式碼並建置 macOS 測試包。Windows 候選包目前在本機以 Node、PowerShell 與 NSIS 建置，使用 Open Token Monitor 0.63.1-corp.3 的執行環境與相依套件。程式碼來自公開儲存庫的上游原始碼與本專案覆層；本機建置不是 SignPath 驗證過的雲端建置。正式簽署前仍需確認上游資格、安裝程式與其內部執行檔的可簽範圍，並建立可驗證的 Windows 建置流程。此次不申請簽署上游程式本身。

## 上游關係與申請範圍

[LAG Codex](https://github.com/saya-k/LAG-Codex-App) 由 [@saya-k](https://github.com/saya-k) 維護，基於 [markku636 的 Open Token Monitor](https://github.com/markku636/open-token-monitor) 與 [Javis603 的 Token Monitor](https://github.com/Javis603/token-monitor) 客製。這是衍生專案，並非上游的官方發行。參見 [MIT 授權](../LICENSE)與[第三方聲明](../THIRD_PARTY_NOTICES.md)。

擬申請範圍僅限本專案維護、由公開原始碼可驗證建置的 Windows 用戶端；不代簽第三方二進位檔、不包含未公開的私有元件。依 [SignPath Foundation 公開條件（草案）](https://signpath.org/terms)，若涉及修改上游軟體，須確認上游已發布簽署版本、分支來源可清楚追溯、發行分支以通常會簽署的上游分支為基礎，並審查上游變更。列出來源不等於已滿足這些條件。上游關係、開源授權、可核實的專案聲譽與同形態發行紀錄仍待確認。

## 擬議分工與逐版人工核准

| 角色 | 擬任成員 | 責任 |
| --- | --- | --- |
| 提交者（Committers） | [@saya-k](https://github.com/saya-k) | 維護原始碼、建置指令與持續整合設定。 |
| 審查者（Reviewers） | [@saya-k](https://github.com/saya-k) | 審查所有非提交者的變更、上游變更及建置流程。 |
| 簽署核准者（Approvers） | [@saya-k](https://github.com/saya-k) | 逐一核對發行來源、測試結果和待簽檔案，手動核准或拒絕每次請求。 |

上述為單一維護者的擬議分工，不代表已有獨立複核、已配置 SignPath 權限或已獲認可。所有參與者須在原始碼平台及 SignPath 啟用多因素驗證。**即使自動測試通過，每個版本仍須人工核准簽署**，不得以自動發布取代核准。

提交前應核對安裝時的[隱私權政策](workday-privacy.zh-TW.md)、停用傳輸的選項、系統變更提示與解除安裝流程，並驗證從公開提交到成品的建置紀錄、產品名稱與版本限制。這些要求仍須實作或驗證，不能只靠文件代替。

如日後獲准並實際使用基金會憑證，Windows 顯示的簽署發行者將是 **SignPath Foundation**，不是個人維護者。簽章不保證程式沒有缺陷。

僅在獲准且成品實際獲簽後，方可在首頁、下載及發行頁連結本政策並使用以下官方署名範本（**目前不適用**）：「Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/)」。

[官方申請說明](https://signpath.org/apply) · [隱私權政策](workday-privacy.zh-TW.md) · [聯絡維護者](mailto:youzicha88@gmail.com) · [返回專案首頁](../README.md)
