# RivalSwitch：如何證明 Uber One 會員資格

TLSNotary 證明「Uber 網站透過 HTTPS 回傳了這些內容」，並只揭露其中一部分。RivalSwitch 的 issuer 核對後簽發優惠券，結帳合約再驗證 issuer 的簽章。

## 現況

- **Proxy 模式的會員欄位證明成功過**（2026-10，舊版揭露規則）：取得 HTTP 200，揭露 `membershipStatus = MEMBER` 與 `membershipBranding = UBER_ONE`。試用會員也符合資格。
- **新版流程尚待真人重跑**：揭露規則、issuer 核對、簽章優惠券與結帳都有自動測試，但還沒有用真實 Uber One 帳號在 Sepolia 跑過一次。
- **MPC 模式尚未跑通**：在建立 prover 與 verifier session 時就中斷，Uber 請求還沒送出。網站固定使用 Proxy 模式，它的[安全假設](https://tlsnotary.org/docs/protocol/proxy-mode/)與 MPC 不同，不能互相代稱。
- **帳號層級防重領尚未啟用**：程式已支援，還缺 Uber 回應中的穩定帳號 ID，見[下方步驟](#啟用帳號層級防重領)。

## 證明流程

1. 網站向 issuer 要一段十分鐘有效的申請訊息，由錢包簽名。issuer 在收到有效簽名後才保存這筆申請。
2. [plugin](plugins/membership.tlsn) 開啟 Uber Eats，從使用者自己的會員頁請求取得登入標頭，透過 TLSNotary 重送同一個請求。
3. 擴充功能顯示即將揭露的內容，使用者同意後才送出。
4. [Verifier Server](https://tlsnotary.org/docs/extension/verifier/) 驗證 TLS session，用帶密鑰的 webhook 把結果送給 issuer。
5. issuer 核對內容、讀取鏈上兌換狀態，再簽發優惠券。RPC 故障會重試；重啟後會接續未完成的申請。

### 揭露的內容

| 方向 | 揭露 | 隱藏 |
| --- | --- | --- |
| 請求 | 方法、路徑、固定的 body | 所有標頭，包含 Cookie、CSRF token、位置 |
| 回應 | 狀態行、通往會員欄位的 JSON 鍵名、兩個會員欄位的值 | 所有標頭、其他欄位的值 |

啟用帳號層級防重領後，會再揭露帳號 ID 給本機 verifier 和 issuer。issuer 只保存用密鑰計算的識別值，不保存原始 ID。

### issuer 如何核對

webhook 裡的 `results` 帶有 `RECV`、`BODY` 之類的標籤，但標籤是證明者自己填的。issuer 不採用它們，而是檢查 `transcript`：那是 verifier 確認過的實際位元組，未揭露的部分會變成 `\0`。[`server/transcript.mjs`](server/transcript.mjs) 要求：

- TLS 主機是 `www.ubereats.com`。
- 請求從第一個位元組起就是核准的方法與路徑，結尾是核准的 body。
- 回應從第一個位元組起就是 `HTTP/1.1 200`。
- `"membershipStatus":"MEMBER"` 這類片段連續且完整。若內容藏在 JSON 字串裡，引號會被跳脫，因此無法冒充。
- 每一層上層鍵名都出現且順序正確，每個片段只出現一次，沒有多餘的揭露內容。

揭露規則和核對規則都由[活動設定](campaigns/uber-one.mjs)產生，不會各改各的。

## 信任界線

- **隱藏的內容仍是未知的。**issuer 能確認上層鍵名的順序，不能從密碼學上證明欄位確實位於那個物件裡。隱藏的請求標頭也可能夾帶第二個請求。要利用這些缺口，攻擊者得讓 `www.ubereats.com` 回傳他能控制、未跳脫的 JSON。
- **信任 verifier 與 issuer。**合約只驗證 issuer 的簽章，不驗證 TLSNotary 證明。
- **同一個 Uber 帳號可以換錢包再領**，直到啟用帳號層級防重領。
- **TLSNotary 不保證網站資料屬實**，只證明網站回傳了什麼。
- Uber 沒有公開保證這個內部端點的格式，隨時可能改變。

因此這套流程只適合測試網展示，不能據此發行真實金錢優惠。

## 啟用帳號層級防重領

需要一個在同一帳號永遠相同、不同帳號不同的 ID，而且要在同一份會員回應裡。

1. 登入 Uber Eats，開啟 DevTools → Network，重新整理 Uber One 頁，找到 `getMembershipHubV1`，把 **Response** 存成 JSON 檔。
2. 登出再登入同一帳號，存第二份。能用另一個帳號存第三份更好。
3. 比對檔案，工具只在本機執行並遮蔽值：

   ```sh
   npm run find:account-id -- a1.json a2.json b.json
   ```

4. 把找到的路徑填入 `campaigns/uber-one.mjs` 的 `accountIdPath`，重新 `npm run build` 並重啟 issuer。

這些 JSON 含個人資料：放在 `.local/`，用完刪除，不要分享。若找不到合適欄位，維持 `null`。啟用後，重設 Demo 要改用 `npm run demo:reset -- --account ACCOUNT_ID`。

TLSNotary 的 `HASH` 揭露方式每次都會加入隨機值，同一帳號會得到不同結果，所以不能拿來防重領。

## 新增其他競品

1. 用自己的帳號登入，在 DevTools → Network 找出承載會員狀態的請求。
2. 確認回應是 JSON、小於 `maxRecvData`，而且網站接受 HTTP/1.1 重送。
3. 選擇能判定資格的最少欄位。路徑裡的鍵名不能重複，也不支援陣列位置。
4. 依 [README](README.md#新增競品活動) 新增設定檔。
5. 至少測試：會員、非會員、同帳號換錢包、過期與重送的申請。

不要把 Cookie、Authorization、完整 HAR 或帳單放進程式庫或 issue。

## 除錯紀錄

2026-10 接通 Uber 時的發現：

- **HTTP 400（Cloudflare）：**補上 `Host`、`Accept-Encoding: identity`、`Connection: close` 與頁面原有的 Uber 標頭後變成 200。
- **會員欄位步驟中斷：**plugin 用了 SDK 已不支援的 `PEDERSEN`。目前只支援 `REVEAL` 與 `HASH`。
- **verifier 出現 `Close(None)` 或 EOF：**這是擴充功能先中斷後的症狀，原因要看擴充功能端第一個錯誤。
- **`maximum number of streams reached`：**先用相同版本的擴充功能與 verifier 跑一個小請求，排除版本不相容。可在 `http://127.0.0.1:7047/info` 查看 verifier 版本。
- **`maxSentData` 會影響預處理時間，**設成略大於實際請求即可。[配置說明](https://tlsnotary.org/docs/protocol/configuration/)
- **標頭順序不固定：**TLSNotary 用雜湊表保存請求標頭，核對規則不能依賴它們的位置。

回報問題時只貼錯誤類別、時間和 session ID。
