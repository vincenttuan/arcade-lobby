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
