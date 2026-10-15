# RivalSwitch：如何證明 Uber One 會員資格

這份文件分別說明**開發者要實作什麼**與**使用者要做什麼**。這裡的「TLSNotary 證明」是 Uber 網站 HTTPS 回應的可驗證證據；「鏈上優惠憑證」則是 RivalSwitch 在驗證通過後核發、可於 imFoodie 結帳使用一次的資格。兩者不是同一個物件。

## 現況與先決條件

- **已完成：**Sepolia 節點設定、優惠憑證合約、一次性優惠結帳，以及使用 Circle Sepolia USDC（`sepUSDC`）作為測試網付款資產的設定。優惠價為 0.1 sepUSDC。
- **已完成 Proxy 模式的會員欄位測試：**Uber 專用 TLSNotary plugin 在本機 Proxy 模式重送會員請求，取得 **HTTP 200** 並選擇性揭露 `membershipStatus = MEMBER`、`membershipBranding = UBER_ONE`；Cookie 與 CSRF 值沒有揭露。本次活動把這兩個標記當作資格條件，**試用會員也符合資格**。MPC 模式尚未跑通。
- **已完成下一階段程式串接，待真人重跑端到端測試：**網站建立錢包簽章挑戰，Verifier Server 將驗證結果透過帶密鑰的 webhook 送到本機 issuer；issuer 檢查欄位後呼叫只允許 issuer 發券的 Sepolia `RivalSwitchRegistry.issue()`。目前合約位址見 `web/deployment.json`；Sepolia 版本支援 issuer 執行 `npm run demo:reset`，作廢舊券並解除該錢包的兌領限制。先前下載的結果 JSON 僅供診斷，不能拿去核發。
- **候選請求已在 Proxy 模式完成欄位測試：**使用者在 Uber Eats 會員管理頁觀察到 `POST https://www.ubereats.com/_p/api/getMembershipHubV1?localeCode=tw-en`，Payload 為 `{"legacyGetSubsManageViewRequestData":{"entryPoint":"SETTINGS"}}`。選擇性揭露結果中的 `membershipAnalyticsMeta.membershipStatus` 為 `MEMBER`，`membershipBranding` 為 `UBER_ONE`。這只確認該回應標為 Uber One 會員；目前沒有從這份回應確認付費／試用區別或權益到期日。Uber 沒有公開保證此內部端點的格式穩定。[Uber 官方說明](https://help.uber.com/riders/article/uber-one-cancellation-and-refund?nodeId=16cd6bfe-e382-4cce-9457-08bb5fa6bd48)

這份瀏覽器請求包含 Cookie、CSRF token、session ID 與位置相關標頭。它們是敏感資料，不得複製進程式碼、文件、測試紀錄或 issue。plugin 必須從使用者當前瀏覽器 session 擷取必要標頭；驗證時保持 Cookie 和 CSRF token 隱藏。前一筆 `availablePaymentProfiles` 回應是付款方式資料，不適合作為會員資格證明。

**測試版的信任界線：**目前 Verifier Server 可驗證揭露的位元組來自 TLS session，但其 webhook 的 JSON-path 資訊是 prover 提供的處理器標籤，Verifier Server 本身沒有重新解析完整 JSON 來確認巢狀路徑。issuer 也沒有穩定的 Uber 帳號 ID，因此只能防止同一錢包使用已兌領的資格，不能防止同一 Uber 帳號換錢包重領。這條流程適合 Sepolia 黑客松展示，不能據此承諾可安全發行真實金錢優惠。

TLSNotary 官方的瀏覽器方案由**擴充功能、站點專用 plugin、Verifier Server**組成。擴充功能可在使用者已登入的瀏覽器中擷取授權請求；plugin 用 `prove()` 重新發出要證明的請求，並指定哪些欄位公開。這不同於把既有網頁截圖或 HAR 檔交給商家。[擴充功能架構](https://tlsnotary.org/docs/extension/) · [Plugin API](https://tlsnotary.org/docs/extension/plugins/)

## 現在可以做的 TLSNotary 重送實驗

專案提供 `plugins/uber-one-discovery.tlsn`，只含公開的端點、Payload 形狀與選擇性揭露規則，**不含任何登入憑證**。網站在建置時把它當文字載入，按鈕透過擴充功能提供的 `window.tlsn.execCode()` 執行。它已在使用者登入的瀏覽器與 Uber 伺服器上完成 Proxy 模式的會員欄位測試；現在網站會建立短效錢包挑戰，並在本機 verifier 的 webhook 通過後由 issuer 核發測試網優惠。

1. 使用 Chrome／Edge／Brave 安裝 [TLSNotary 擴充功能](https://tlsnotary.org/docs/extension/)。先跑[官方互動教學](https://demo.tlsnotary.org/tutorial/)確認擴充功能可用。
2. 在自己的電腦啟動 [TLSNotary Verifier Server](https://tlsnotary.org/docs/extension/verifier/)。目前官方儲存庫主分支可從 `tlsn-extension/servers` 執行 `cargo run -p tlsn-verifier-server`，或在儲存庫根目錄執行 `npm run docker:up` 啟動本機 demo 服務。不同版本的目錄可能不同，請以該版本 README 為準。本 plugin 預設連 `http://127.0.0.1:7047`，WebSocket proxy 連同一埠。先確認 `http://127.0.0.1:7047/health` 回覆 `ok`；若 verifier 位址不同，修改 plugin 中的 `verifierUrl` 與 `proxyUrl`。
3. 在 RivalSwitch 專案執行 `npm run build` 與 `npm run serve`，用安裝 TLSNotary 擴充功能的 Chrome／Edge 開啟 `http://127.0.0.1:4173`，依畫面上的「第一步」或「下一步」按鈕操作。Chrome 會先開啟 **TLSNotary web proof request** 授權視窗，詢問是否允許 `127.0.0.1` 執行此 plugin。審閱後若要繼續，可選官方標示 Recommended 的「1 Yes, approve before any data is shared」。這是使用者的資料分享許可，RivalSwitch 不代替使用者選擇。Uber Eats 視窗只會在此步完成後出現。不需要開發者主控台或手動貼上 plugin。**不要貼瀏覽器的 Copy as fetch；它包含 Cookie、CSRF token 和可能的定位資訊。**
4. Plugin 會開啟由擴充功能管理的 Uber Eats 視窗。在該視窗登入並前往 Uber One 會員管理頁；等 plugin 顯示「已找到會員請求」，再按「產生會員證明」。它會從當前請求擷取必要標頭，呼叫 `prove()` 重送 `POST /_p/api/getMembershipHubV1`。Cookie 與 CSRF token 只作為請求認證使用，揭露規則只公開兩個標頭的名稱（`hideValue: true`），不揭露其值。
5. 驗收先看擴充功能與 verifier 記錄是否完成證明，且受證明回應包含 `membershipStatus = MEMBER`、`membershipBranding = UBER_ONE`。若回應過大、逾時、缺少標頭或 JSON path 無法揭露，先記下**不含登入資訊**的錯誤類型，再縮小端點或調整 plugin。40 KB 左右的原始回應超過官方預設 `maxRecvData`，因此實驗版提高接收上限至 128 KB；傳送上限先採 8 KB。實際請求超過 8 KB 時要再調整，不能截短 Cookie 或 CSRF token。[TLSNotary 配置說明](https://tlsnotary.org/docs/protocol/configuration/)

### 目前遇到的 MPC 預處理錯誤

2026-10-15 的第一次真實測試中，plugin 找到了會員請求，prover WebSocket 也成功連上本機 verifier，但在 MPC-TLS 的 `accept()` 預處理階段出現 `tlsn_mux::connection::active: maximum number of streams reached` 與 `context mux error`，尚未連到 Uber 重送會員 API。後面的 `Expected text message for reveal_config, got: Close(None)` 是該次 session 已關閉之後的結果，不能據此判定是 JSON path 問題。**根因仍待確認；目前不能宣稱產生了 Uber One 證明。**

第二次以 8 KB 傳送上限重試時，verifier 先看到 prover 的控制 WebSocket 關閉，接著才記錄 `not connected`；該次沒有出現 `maximum number of streams reached`。這只能確定 client 端先中斷，不能單靠 verifier 紀錄判斷是請求大小、TLS、擴充功能版本或其他錯誤。Plugin 浮層現在會顯示證明進行中的階段及失敗前的最後階段，且同時間只允許一筆證明。下一次要同時記錄該階段與擴充功能內部的**不含敏感請求內容**錯誤類型。

第三次仍在 `CONNECTING` 失敗。這個階段是擴充功能建立 prover 與 verifier session；Uber 請求尚未送出。網站現在另提供「使用 Proxy 模式診斷」入口：它仍使用 TLSNotary 的選擇性揭露，但本機 verifier 會作為通往 Uber 的網路代理，安全假設與 MPC 模式不同；它只用於定位目前的 MPC 建立錯誤，不能把成功的 Proxy 結果說成 MPC 證明。[TLSNotary Proxy 模式](https://tlsnotary.org/docs/protocol/proxy-mode/) 測試失敗會回傳不含登入資料的錯誤類別與最後階段，讓網站可顯示結果並重新開始一次測試。

第四次 Proxy 測試完成了與 Uber 的 TLS 連線，但停在 `PROCESSING_TRANSCRIPT`，verifier 隨後因 prover 關閉而收到 EOF。先前從 Chrome 網路面板擷取的 JSON 確有會員欄位；重送後的實際 HTTP 回應仍可能不同。為定位解析／揭露錯誤，網站的 Proxy 診斷現只要求揭露 HTTP 方法、路徑與狀態碼，**完全不檢查或證明 Uber One 會員欄位**。若這個基礎證明成功，優先檢查完整 plugin 的 JSON 欄位揭露與敏感標頭承諾；若仍停在 `PROCESSING_TRANSCRIPT`，優先檢查實際 HTTP 回應格式或擴充功能的 transcript parser。診斷結果不可用於優惠核發。

第五次 Proxy HTTP 基礎證明成功，但已驗證的回應狀態是 **HTTP 400**，不是會員 JSON。這解釋了為何前一次完整 plugin 無法找到會員欄位。原始瀏覽器請求與 plugin 的 JSON body 形狀一致；plugin 之前只重送 Cookie、CSRF、session ID 等少數標頭。現在從**同一筆即時請求**補入 Uber client、referer 與位置相關標頭，再由使用者重新測試。這些標頭會送回 Uber；揭露規則不向 verifier 公開其值。網站會顯示實際 HTTP 狀態，只有基礎測試得到 200 才顯示「Proxy 會員欄位測試」入口。即使會員欄位證明成功，仍不能據此區分付費與試用。

第六次重試在加入上述標頭後，TLSNotary 送出的請求由約 6.8 KB 增至 7.3 KB，與新增標頭相符；因標頭內容沒有揭露，單靠長度無法逐一確認。Uber 仍回覆 **HTTP 400**。本機 verifier 記錄的接收資料約 316 bytes。單看狀態碼無法確定 Uber 拒絕的原因。網站在 HTTP 400 後提供獨立的「查看 HTTP 400 回應」診斷：這會再送出一筆請求，並將**下一次回應的整個 body**揭露給本機 verifier。下一次可能意外回傳 200，body 可能包含私人會員資料；因此只應在信任本機 verifier 時使用。下載的診斷 JSON 也只能在私人裝置檢查；若要回報問題，只分享刪去個資後的錯誤代碼或錯誤類型，**不要分享完整 JSON**。此診斷同樣不能證明會員，也不能核發優惠。

這次揭露的 155 字元回應 body 只有 Cloudflare 的「400 Bad Request」HTML，沒有 Uber API 的 JSON 錯誤代碼。Cloudflare 官方將 400 列為可能由請求語法、內容、訊息框架或路由問題造成，**不能只憑此頁判定唯一根因**。[Cloudflare 400 說明](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-400/) TLSNotary 原始碼中的 Uber 範例明確設定 `Host`、`Accept-Encoding: identity`、`Connection: close`；RivalSwitch 的 plugin 現已補齊。下一次應先執行「重新檢查 HTTP 狀態」，確認是否仍為 400；若是，改查實際送出的 HTTP/1.1 framing，不再反覆揭露同一個錯誤 body。

補齊上述 HTTP 標頭後，下一份僅揭露方法、路徑與狀態碼的 Proxy 證明得到 **HTTP 200**，但**仍未證明 Uber One 會員**。隨後的會員欄位測試在 prover 端中斷；verifier 的 `Expected text message for reveal_config, got: Close(None)` 與 EOF 是連線關閉後的症狀，不能據此判定 Uber 回應又失敗。檢查 plugin 發現該步驟仍使用目前 SDK 不支援的 `PEDERSEN` handler，現已改為只揭露 Cookie 與 CSRF 標頭名稱並隱藏值。下一次應重新載入網站後再測會員欄位，並以擴充功能的第一個錯誤為準。

修正 handler 後，會員欄位測試的結果含 **HTTP 200**，並分別揭露 `"membershipStatus":"MEMBER"` 與 `"membershipBranding":"UBER_ONE"`。結果 JSON 只含揭露片段；不能把它單獨當作可供外部商家驗證的完整證明。網站先前誤以為結果項目仍附有 `params.path`，因此可能顯示 `MEMBERSHIP_UNCONFIRMED`；已改為從這兩個被揭露的 JSON 鍵值讀取。這一步仍未證明付費、有效期或同帳號防重複領取，也不會自動核發鏈上資格。

為排除設定與版本問題，可依序做以下檢查：

1. 重新整理 RivalSwitch 網頁再啟動測試，確保載入最新版 plugin（目前 `maxSentData = 8192`、`maxRecvData = 131072`）；每次只執行一個證明工作。大小上限是協議預算，特別是傳送上限會影響預處理負擔。[TLSNotary 配置說明](https://tlsnotary.org/docs/protocol/configuration/)
2. 對照安裝的擴充功能版本與本機 verifier 的建置版本。本機可開 `http://127.0.0.1:7047/info` 查看 verifier 資訊；2026-10-15 讀到 `tlsn_version: 0.1.0-alpha.15`、`git_hash: dev`，其中 `dev` **無法證明** Docker 映像與某個擴充功能建置完全相同。建議從同一 TLSNotary 原始碼版本建置擴充功能與 verifier。[官方互動教學](https://demo.tlsnotary.org/tutorial/)使用預先設定的 verifier，可先用來檢查擴充功能；另需用同版本的擴充功能與本機 verifier 做一筆小型請求，才能檢查這部本機 verifier。[官方本機測試說明](https://tlsnotary.org/docs/extension/verifier/)
3. 若本機小型請求也在預處理出現相同 `maximum number of streams reached`，先處理擴充功能／verifier 的相容性或上游問題；不要再調 Uber 的 JSON path。若小型證明成功而 Uber 請求失敗，再比對兩者的資料大小、TLS 相容性與請求標頭。分享錯誤時只貼時間、session ID、第一筆 verifier ERROR 與擴充功能中不含請求內容的錯誤類型；**不要貼 Copy as fetch、Cookie、CSRF token 或完整 HAR**。

本次活動只要求 Uber One 會員標記，因此不需要額外辨認付費或試用。若日後改成僅限已付費會員，才需要另找可靠的付費與權益時效資料，並重新設計資格規則。

## 開發者：從 Uber 網頁到可驗證證明

### 1. 找出真正承載會員狀態的請求

1. 使用團隊可合法使用的 Uber One 帳號，在 Chromium 瀏覽器登入 Uber Eats／Uber，開啟「Uber One → 管理會員」。本次活動接受試用會員。
2. 在瀏覽器開發者工具的 **Network → Fetch/XHR** 中重新整理會員頁，確認上述候選請求仍由頁面發出，記下回應狀態、格式與資格欄位。只在本機檢查請求；不要把完整 Cookie、Authorization header、HAR、帳單或私人截圖提交到程式庫。
3. 本次活動的最低條件是同一筆受證明的回應中 `membershipStatus = MEMBER`、`membershipBranding = UBER_ONE` 及 HTTP 200。若要阻止同一個 Uber 帳號換錢包重複使用，還需要能穩定代表該帳號的識別值；目前尚未取得。
4. 確認回應足夠小、請求可以由 TLSNotary plugin 在登入狀態下重送，而且目標主機與 TLS 版本相容。[TLSNotary FAQ](https://tlsnotary.org/docs/faq/)

### 2. 寫 Uber One plugin，僅揭露必要資訊

先照 [TLSNotary 官方瀏覽器教學](https://tlsnotary.org/docs/extension/) 安裝 Chromium 擴充功能並跑通範例 plugin，再參照 [plugin 文件](https://tlsnotary.org/docs/extension/plugins/) 製作 Uber One 版本：

1. 透過 `openWindow()` 開啟 Uber 網站，讓使用者在 Uber 自己的登入頁完成登入；plugin 用 `useRequests()` 與 `useHeaders()` 找到第 1 步確認的請求和授權標頭。
2. 使用 `prove(requestOptions, proverOptions)` 對**該筆實測請求**產生證明；`requestOptions` 需要實際 URL、方法及必要標頭，`proverOptions` 指定 Verifier Server、WebSocket proxy、資料大小上限及揭露規則。不要手動收集使用者密碼，也不要讓使用者把 Cookie 貼進 RivalSwitch 網頁。
3. `handlers` 只揭露安全的請求方法與路徑、成功狀態碼、以及資格判定必需的 JSON 欄位。Cookie 或 Authorization header 的值應保持隱藏。這版 plugin 對 Cookie 與 CSRF 標頭使用 `REVEAL` 加 `hideValue: true`，只揭露標頭名稱；目前 SDK 的 handler action 支援 `REVEAL` 與 `HASH`，不支援舊的 `PEDERSEN` 寫法。**不要揭露授權標頭的值**。如果 URL 路徑或查詢參數本身帶有敏感 token，也不要直接揭露整個 request target，應先換一個安全端點或調整驗證設計。[欄位處理與安全範例](https://tlsnotary.org/docs/extension/plugins/)

以下只是 `handlers` 的**形狀示意**；JSON path 必須在第 1 步從真實回應確認後填入，不能直接執行：

```js
const handlers = [
  { type: 'SENT', part: 'METHOD', action: 'REVEAL' },
  { type: 'SENT', part: 'REQUEST_TARGET', action: 'REVEAL' },
  { type: 'SENT', part: 'HEADERS', action: 'REVEAL', params: { key: 'Cookie', hideValue: true } },
  { type: 'RECV', part: 'STATUS_CODE', action: 'REVEAL' },
  { type: 'RECV', part: 'BODY', action: 'REVEAL', params: { type: 'json', path: '<實測方案欄位>' } },
  { type: 'RECV', part: 'BODY', action: 'REVEAL', params: { type: 'json', path: 'data.body.membershipHubViewData.membershipHubViewResponse.membershipAnalyticsMeta.membershipStatus' } },
  { type: 'RECV', part: 'BODY', action: 'REVEAL', params: { type: 'json', path: 'data.body.membershipHubViewData.membershipHubViewResponse.membershipAnalyticsMeta.membershipBranding' } },
];
```

若防止跨錢包重複領取需要 Uber 帳號 ID，**RivalSwitch 的私有驗證服務必須能取得該識別值**，才能為每個活動計算帶密鑰的匿名化識別值；imFoodie 與鏈上仍不需要知道原始 ID。這是 MVP 的隱私取捨：使用者不交出完整帳單，但驗證服務可能得知道最少量的帳號識別資訊。只對帳號 ID 做一般公開雜湊，容易被猜測或關聯，不應當作完整隱私保護。

### 3. 驗證證明，才核發鏈上資格

RivalSwitch 應運行自己信任的 TLSNotary Verifier Server，或明確信任另一個驗證者。官方 Verifier Server 參與證明流程，可把已揭露的 transcript 經過受保護的 webhook 交給業務後端；單看前端傳來的「我驗證成功」字串或截圖**不能核發資格**。[Verifier Server 文件](https://tlsnotary.org/docs/extension/verifier/) · [驗證原理](https://tlsnotary.org/docs/protocol/verification/)

後端核發前至少檢查：

1. 證明／驗證者結果可信，且來自新建立、未使用過的驗證 session；把 session 與使用者要接收憑證的錢包簽章、短效挑戰綁定，拒絕過期或重播。
2. TLS 伺服器身分是事先允許的 Uber 主機，請求方法及路徑是核准的會員資料端點，回應成功且欄位來自同一個受證明的回應。不要接受由使用者自行提交的 JSON 當成 TLSNotary 結果。
3. 本次活動規則為 `membershipStatus = MEMBER` 且 `membershipBranding = UBER_ONE`；試用會員也通過。未來若改動資格，需明確定義過期、暫停等狀態。
4. 目前用 `HMAC_服務密鑰(活動 ID || 錢包)` 作為鏈上 nullifier，能阻止同一錢包已兌領後再用同活動資格，但不能阻止同一 Uber 帳號換錢包重領。若要做到帳號層級防重領，須在不公開帳號 ID 的前提下取得穩定識別值，再改為帳號衍生的 nullifier。

**重要實作界線：**Sepolia 網站目前已切換到 issuer-only registry，畫面不再提供 `issueDemo()` 按鈕。新流程尚待真人在瀏覽器產生一次新證明，確認 webhook、鏈上核發與結帳能端到端完成。這也不會自動補足前述 JSON 路徑與跨錢包防重領限制。

### 4. 驗收與失敗方案

- 先測：一般會員、試用會員、非會員、同帳號換錢包、重送舊 session，以及錯誤主機／回應路徑。對不明狀態採拒絕核發。
- 若真實 Uber 回應無法用 TLSNotary 證明，改用團隊控制的**模擬會員資料站**完成 plugin → verifier → issuer → Sepolia 結帳的端到端展示；畫面和簡報都要清楚標示這是替代資料源，不能宣稱已驗證真實 Uber One。

## 使用者：目標產品體驗

> 以下流程已在網頁中接線，尚待新的一次 Uber One 真人證明完成端到端驗收。

1. 在支援 TLSNotary 的 Chromium 瀏覽器安裝官方擴充功能，打開 RivalSwitch，選擇「證明 Uber One 資格」。安裝方式見[官方說明](https://tlsnotary.org/docs/extension/)。
2. 在擴充功能開出的 Uber 頁面登入自己的帳號，進入 Uber One／管理會員頁。**帳密只輸入 Uber 頁面**，不輸入 RivalSwitch。
3. 本次揭露方法、路徑、請求中的 `entryPoint = SETTINGS`、Cookie／CSRF 標頭名稱、HTTP 狀態，以及 `MEMBER` 與 `UBER_ONE` 標記；Cookie／CSRF 的值不揭露。同意後按浮層的「產生會員證明」。不需上傳帳單或截圖。試用會員也符合資格。
4. 連接 Sepolia 錢包，簽署這次申請的短效挑戰；RivalSwitch 驗證通過後，將一次性優惠憑證核發到該錢包。錢包需要少量 Sepolia ETH 才能支付之後的鏈上交易費。
5. 從 [Circle 測試網水龍頭](https://faucet.circle.com/) 取得 Sepolia USDC，在 imFoodie 畫面確認 **0.1 sepUSDC** 優惠價，先在錢包核准 USDC 額度，再結帳。付款與使用憑證會在同一筆交易完成；用過後不能再次享同一資格優惠。

**隱私告知：**鏈上錢包、活動與兌領紀錄是公開的；TLSNotary 允許隱藏未揭露的回應欄位，但本方案的驗證服務可能需要看見穩定帳號識別值以阻止跨錢包重複使用。產品應在使用者按下證明前清楚呈現揭露欄位、接收者與保存期限。
