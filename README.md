# 經典遊戲大廳

小瑪莉、金撲克 5PK、金撲克 7PK 的共用入口與 Google 登入。

- 大廳：https://vincenttuan.github.io/arcade-lobby/
- 小瑪莉：https://vincenttuan.github.io/small-mary/player.html?openExternalBrowser=1
- 5PK：https://vincenttuan.github.io/golden-poker-5pk/
- 7PK：https://vincenttuan.github.io/golden-poker-7pk/

## 共用登入契約

三款保留各自 Firebase 專案、UID、資料庫、安全規則及積分。`shared/arcade-auth.js` 使用一次 Google popup 取得的 access token，在記憶體中呼叫各專案的 `signInWithCredential`。不傳 URL token、不自行儲存 OAuth token、不共用積分。

必要後台設定：三個 Google provider 使用小瑪莉既有 OAuth client；所有 popup 統一透過 `small-mary-vincenttuan.firebaseapp.com` 處理。Google client secret 僅留在 Firebase provider 設定，絕不放進網站原始碼。使用各專案原本不同的 OAuth client 會造成 `auth/invalid-credential`。此設定需完成後才能宣稱三站共用登入可用。

各專案自帶相同模組副本，以相同名稱初始化 Firebase app：`small-mary`、`golden-poker-5pk`、`golden-poker-7pk`。全部明確使用 `browserLocalPersistence`。同一 origin (`https://vincenttuan.github.io`) 下各路徑共享各自的具名 Firebase session。

整合 API：`await createArcadeAuth({appSdk,authSdk,gameId,migrateLegacyDefault,onSyncStatus})` 回傳 `{app,auth,signIn,signOutAll,sessions,watch}`。`signIn()` 必須直接在按鈕點擊事件內呼叫，完成 Promise 後才提示可切換。任何部分失敗都要顯示 `error.message`，避免誤報三款完成。`signOutAll()` 一併登出三款。

5PK/7PK 原 `[DEFAULT]` session 透過官方 `updateCurrentUser` 遷移到同一 apiKey 的具名 app，完成後清除 legacy session。此操作只改本機儲存位置，不遷移帳號或資料。小瑪莉原有 app name 不變。

升級前僅登入其中一款的玩家，需要一次 Google 登入為其他專案建立 session；不能從既有 Firebase ID token 還原 Google OAuth credential。不同瀏覽器、無痕視窗、裝置及 LINE 內嵌瀏覽器不共用登入。大廳會列出每款狀態；登入異常不阻擋直接遊戲連結。

遊戲可用性以各站維護狀態為準。大廳不寫入玩家、排行榜或計分資料。預覽是遊戲 UI 截圖，未包含姓名或帳號資訊。

## 開發與部署

`npm test` 執行登入協調測試；`npm run serve` 開啟 http://127.0.0.1:4190/；`node scripts/build.mjs` 產出僅含公開網站檔案的 dist。推送 main 後 GitHub Actions 測試並發布 Pages。

Firebase 參考：[Google sign-in](https://firebase.google.com/docs/auth/web/google-signin)、[Auth persistence](https://firebase.google.com/docs/auth/web/auth-state-persistence)。

## LINE 開啟方式

LINE 內點擊不帶參數的大廳網址，會在載入 Firebase 前顯示外部開啟提示並嘗試 Chrome。Android 使用 intent，iPhone 使用 Chrome scheme；1.5 秒後若尚未切換，改用附有 `openExternalBrowser=1` 的原網址。已有此標記不自動重跳，保留手動開啟／複製按鈕。一般瀏覽器不跳轉。手機系統可能禁止自動啟動 App，這時需點按鈕或 LINE 選單；不能保證所有手機無需操作。

大廳、5PK、7PK 自帶 `shared/line-browser.js` 的相同副本；小瑪莉保留既有同類流程。參考：[LINE 官方外部瀏覽器參數](https://developers.line.biz/en/docs/line-login/using-line-url-scheme/#opening-url-in-external-browser)。

## 遊戲內點數轉帳

`shared/arcade-transfers.js` 提供三款遊戲共用的轉帳介面與 HTTP client。支援自己的跨遊戲帳戶及其他玩家（包含同遊戲），每筆 1～100,000 整數點。玩家先選轉入遊戲與收款人，再核對玩家編號、點數及轉出後餘額，最後確認送出。收款帳戶須先進入目標遊戲建立安全存檔。

扣點與入帳由小瑪莉既有 Apps Script 中央協調器處理，各遊戲仍保有自己的原帳戶與積分。介面只顯示後端完成的結果，不直接寫入餘額；無法確認的請求會保存原編號，重整後可查詢或重試同一筆。LocalStorage 僅保存待確認的轉帳資料，沒有登入憑證。完整 API、永久防重複回執、故障恢復與接入方法見 [TRANSFER-CONTRACT.md](shared/TRANSFER-CONTRACT.md)。

必須先部署三款後端相容更新、驗證中央轉帳及恢復工作，再啟用各遊戲入口。本大廳僅維護共用程式副本，不另外提供一套扣點服務。轉帳前端測試涵蓋上下限、身分切換、斷線重試、保留原編號及儲存失敗；後端與跨專案故障測試由各遊戲專案維護。

## Google Apps Script 配額保護

三款後端由同一 Google 帳戶執行，共用該帳戶的每日配額。依 [Google 官方配額說明](https://developers.google.com/apps-script/guides/services/quotas?hl=zh-tw)，一般帳戶的 URL Fetch 為每日 20,000 次、Properties 讀寫為每日 50,000 次；不是每款遊戲各有一份。重設依首次要求後 24 小時計算，不能承諾午夜恢復，數值也可能由 Google 調整。

`shared/arcade-quota.js` 是三款共用的前端暫緩機制。只有後端確認 Google 每日 URL Fetch 額度耗盡，才在同一瀏覽器暫緩三站的後端請求；不定時探測、不在倒數結束自動重送。已由 Firebase 權威回執確認完成的操作仍可正常返回，結果未明的操作保留原請求編號，避免重複扣點。

後端省請求方案的本機計數如下；這不是即時服務狀態，也不代表真人操作速度的改善比例：

| 遊戲 | 原本一般操作 URL Fetch | 快取命中後 | 未命中時 |
| --- | ---: | ---: | ---: |
| 小瑪莉 | 4 | 3 | 4 |
| 金撲克 5PK | 9 | 6 | 9 |
| 金撲克 7PK | 9 | 6 | 9 |

小瑪莉短暫快取服務設定，正式寫入仍由當下資料庫規則檢查維護、停權與版本。5PK／7PK 只快取排行榜及監控等衍生資料和 ETag，衝突時重新讀取。身份驗證、餘額、私牌與扣入帳回執不快取。快取可提早失效，衝突和修復也會增加呼叫；各站內部預算不等於 Google 的實際剩餘額度。

完整錯誤格式、冷卻與重試契約見 [QUOTA-CONTRACT.md](shared/QUOTA-CONTRACT.md)，版本與驗收範圍見 [QUOTA-ROLLOUT.md](shared/QUOTA-ROLLOUT.md)。前端保護可獨立發布，但須配合新版後端回傳明確配額資訊才會生效；後端變更另需隔離驗收與部署，不能把前端上線視為後端省額度版已啟用。

## 每人最近 24 小時用量提醒

三款遊戲以後端已驗證的 Google 身分合計已記錄的 URL Fetch 嘗試，達到 1,000 次顯示非阻擋提醒。計數從接入新版後開始，不能以歷史牌局數還原過去的實際呼叫。提醒不會封鎖玩家、不改動分數，也不觸發額外 HTTP 查詢。

每次呼叫滿 24 小時後逐筆移出視窗，低於門檻時解除；不在午夜歸零，持續使用會延後。前端到預計解除時間先顯示「等待下次正常操作確認」，收到下一個正常回覆後才更新或清除，避免忽略其他裝置仍在使用。重新整理或登出不清除伺服器計數。

私有 `ArcadeUsage` Apps Script Library 共用 ScriptProperties 與短鎖，一般既有帳號的每次回報增加一次屬性讀取及一次寫入，零 URL Fetch；首次身分另有容量掃描。保留最新 1,000 筆時間足以精確判定門檻，超過時顯示「至少 1,000」，不聲稱為 Google 的完整帳單計數。平台硬終止、儲存或短鎖失敗可能漏記；統計失敗不影響已完成的遊戲結果。

共用介面與整合規格見 [USAGE-CONTRACT.md](shared/USAGE-CONTRACT.md)，固定 Library 版本與隔離驗收記錄見 [usage-deployment.json](server/usage-deployment.json)。各遊戲保留原有 Firebase 專案、Google 登入與計分服務；此功能不啟用跨站轉帳或背景排程。

## 監控頁的免費用量估算

[小瑪莉監控頁](https://vincenttuan.github.io/small-mary/monitor.html) 提供開發者手動查詢三款遊戲的已記錄外連嘗試、各站分量、統計時間及最近一次 Google 日額度耗盡回報。查詢使用小瑪莉登入驗證，通常增加一次 Google URL Fetch，沒有資料庫寫入、輪詢或自動重試。查詢失敗保留上次資料並標示過期；登出或切換帳號會清除畫面資料。

Google 沒有提供 URL Fetch 實際剩餘查詢 API，因此實際剩餘永遠標為未知。三款都開始收集滿 24 小時後，才顯示以一般帳戶 20,000 次上限減去已記錄用量的參考估算。統計使用分鐘桶，左側邊界可能多含最多 59 秒；此滾動視窗不等於 Google 的重設週期。未接入腳本、編輯器維護、平台硬終止與漏報仍可能消耗配額，不能把估算當成可用保證。

Library v3 另以三個固定站點記錄總量，包含未通過登入驗證的匿名外連，不套用個人 1,000 次截斷。匿名數字不歸給任何玩家；聚合統計只由驗證通過的開發者查詢。每次非空回報增加一次 Properties 讀取和一次寫入，零新增 URL Fetch；個人提醒的屬性成本另計。統計故障不影響遊戲結果。完整契約見 [QUOTA-MONITOR-CONTRACT.md](shared/QUOTA-MONITOR-CONTRACT.md)，部署及隔離驗收見 [quota-monitor-deployment.json](server/quota-monitor-deployment.json)。
