# 旅行手帳 🧳

給旅伴一起即時共編的旅遊 web app，手機開就能用，不用安裝。

## 功能

- **🗓 每日行程**：依出發日到回程日自動排出每一天，行程按時間排序，地點可一鍵開 Google 地圖。
- **💰 旅伴共同記帳**：記下誰先付、誰要分攤，自動算出每人收支，並給出「最少轉帳次數」的結清方式。
- **🧳 行李清單**：內建常用清單，可自訂分類、指定誰負責帶共用物品，打勾看打包進度。
- **🎫 訂位資訊卡**：機票、住宿、租車的確認碼、地址、電話集中一處，開過一次後沒網路也能看。
- **🗺 存到 Google 我的地圖**：一鍵匯出整趟旅程的景點，匯入 Google 我的地圖就有一張專屬這趟旅行的地圖；每個地點都可連到 Google 地圖或貼上分享連結。
- **💱 多幣別記帳**：每筆可選幣別，自動抓匯率換算成主要幣別再分帳。
- **📖 旅程回顧**：把每天的路線、日記和照片整理成一頁，可分享唯讀連結或存成 PDF。
- **📷 每日照片與日記**：每天寫一段日記、加照片和說明，文字自動儲存，照片會自動縮小以節省空間。

## 多人共編

資料存在 Firebase（Google 的雲端資料庫），旅伴之間即時同步：

1. 建立旅程後，按右上角「分享」把連結傳給旅伴。
2. 旅伴打開連結、選自己的名字，就能一起編輯。
3. 日記每個人各寫各的，照片大家都能加；離線時的修改會在連上網路後自動同步。

拿到分享連結的人才能看到這趟旅程，請只傳給旅伴。

## 第一次設定 Firebase（只要做一次）

1. 到 [Firebase 主控台](https://console.firebase.google.com/) 建立專案。
2. 「建構 → Authentication」→「登入方式」啟用 **匿名**。
3. 「建構 → Firestore Database」→ 建立資料庫（地區可選 `asia-east1`），進入「規則」分頁，貼上本 repo 的 [`firestore.rules`](firestore.rules) 內容後發布。
4. 專案首頁新增 **網頁應用程式**，把拿到的 `firebaseConfig` 貼進 [`firebase-config.js`](firebase-config.js)。

## 在本機測試

```bash
npx firebase-tools emulators:start --only auth,firestore --project demo-travel
python3 -m http.server 8000
# 打開 http://localhost:8000/?emulator
```

## 發布到網路

在 GitHub repo 的 **Settings → Pages**，Source 選 `Deploy from a branch`，分支選 `main` / `(root)`。

`vendor/firebase.js` 是 Firebase JS SDK 打包後的檔案，讓網站不需要建置步驟就能直接放上 GitHub Pages。
