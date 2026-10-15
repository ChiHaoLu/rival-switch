# RivalSwitch

> 讓顧客證明自己擁有競品的會員資格，立即取得轉換優惠；新平台無須索取帳單或登入資料。

## 產品概念

RivalSwitch 是一個「可驗證的競品轉換優惠」協議。黑客松版本以 **Uber One 會員轉到 imFoodie** 為場景：顧客從自己的 Uber 帳號產生 TLSNotary 證明；RivalSwitch 驗證會員資格並發行鏈上優惠憑證；imFoodie 的鏈上結帳合約在付款當下查驗並使用憑證，直接收取轉換優惠價。imFoodie 是本專案的示範外送平台，優惠內容與價格由團隊設計。

Sepolia 示範結帳使用 [Circle 的 Ethereum Sepolia USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses)（`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`）。優惠價為 **0.1 sepUSDC**，原價為 **0.15 sepUSDC**；此為沒有貨幣價值的測試網代幣，可到 [Circle 測試網水龍頭](https://faucet.circle.com/) 領取。付款交易另需 Sepolia ETH 支付 gas。

「證明正在使用競品，換取轉換優惠」已有其他產業的商業先例：Loop11、JetBrains 和 OWC 都提供競品轉換優惠，並要求顧客提交競品購買證明（aka 發票/收據）。[Loop11](https://www.loop11.com/competitive-discount/) · [JetBrains](https://www.jetbrains.com/store/competitive/) · [OWC](https://software.owc.com/competitiveupgrades/)

## 要解決的問題

| 角色 | 現行做法的痛點 | RivalSwitch 提供的體驗 |
| --- | --- | --- |
| 顧客 | 為了轉換優惠提交 Uber One 帳單或會員頁截圖，可能暴露姓名、付款資訊或其他帳號資料 | 只揭露判斷會員資格所需的資訊，立即看到優惠價格 |
| imFoodie（商家） | 無法單靠顧客的 Email 判斷其 Uber One 資格；截圖也容易被偽造 | 依已驗證的會員狀態，直接建立對應價格的訂單 |

TLSNotary 的作用是證明指定網站透過 HTTPS 回傳了哪些資料，並選擇性揭露其中的欄位。它**不會替網站保證資料本身真實**；商家仍須決定信任哪些資料來源、哪些購買紀錄符合活動規則。[TLSNotary 介紹](https://tlsnotary.org/docs/intro/)

**實作與操作細節：**[開發者如何在 Uber 網頁找可證明回應，以及使用者應如何取得資格](TLSNOTARY.md)。本次活動接受 `MEMBER`／`UBER_ONE` 標記，包含試用會員；文件記錄了 Sepolia 示範版的信任限制。

## 使用流程

1. imFoodie 建立跳槽活動：「Uber One 會員（含試用）購買 imFoodie 三個月會員方案享轉換價。」
2. 顧客登入 Uber 帳號，Uber 官方說明可在帳號的 Uber One／管理會員頁查看與管理會員資格，且可透過網頁操作；實際可證明的回應仍須測試。[Uber One 說明](https://help.uber.com/riders/article/how-do-i-cancel-my-uber-one-subscription?nodeId=2748c138-d8b9-49a7-b6ee-3e2bb07bae28) · [網頁操作說明](https://help.uber.com/riders/article/uber-one-cancellation-and-refund?nodeId=16cd6bfe-e382-4cce-9457-08bb5fa6bd48)
3. TLSNotary 對 Uber 的實際 HTTPS 回應產生證明。第一版只要求 `membershipStatus = MEMBER` 與 `membershipBranding = UBER_ONE`，因此試用會員也符合資格；不公開完整帳單與登入憑證。
4. RivalSwitch 在鏈下驗證證明與活動規則，為顧客發行有期限、限用一次的鏈上優惠憑證。
5. 顧客在 imFoodie 的鏈上結帳介面連接錢包。結帳合約查驗憑證的發行者、活動、持有人、期限及使用狀態，然後依優惠價格收取測試代幣，並在**同一筆交易**中標記憑證已使用。
6. imFoodie 根據成功的鏈上購買事件開通示範會員方案；交易失敗時，不會收款，也不會消耗優惠資格。

## 鏈上優惠資格的發行與使用

區塊鏈負責記錄**誰核發優惠資格、何時到期、是否已兌領**，並在結帳交易中執行優惠價格。TLSNotary 證明由鏈下驗證者檢查；智能合約不直接讀取 Uber 網站。TLSNotary 官方指出，目前把資料用於鏈上應用的實務作法是由鏈下驗證者確認後再提供結果；因此鏈上憑證代表「RivalSwitch 驗證者認可此資格」，不是完全無需信任第三方。[TLSNotary FAQ](https://tlsnotary.org/docs/faq/)

黑客松版本使用 Sepolia 上的 RivalSwitch 憑證合約。憑證包含活動識別碼、顧客錢包、到期時間及錢包衍生的匿名化識別值；**不把 Uber 帳單、會員頁、帳號 ID 或登入資料寫上鏈**。目前沒有穩定 Uber 帳號 ID，因此無法防止同一帳號換錢包重領。未來若取得可安全驗證的穩定識別值，才能實作帳號層級的防重領。

**目前實作選擇：**Sepolia 網站已切到 issuer-only 憑證合約，本機 verifier 的 webhook 通過後才可由 issuer 核發；EAS 保留為後續可選整合。此路線尚待真人端到端重跑，且驗證者尚未獨立確認 JSON 路徑，僅適合測試網示範。

RivalSwitch 提供可供鏈上結帳服務整合的 `isEligible(錢包, 活動, 憑證 ID)` 查驗介面，以及僅限授權結帳合約呼叫的兌領介面；imFoodie 是第一個示範整合。它的結帳合約在一筆交易內查驗資格、確認匿名化識別值尚未兌領、收取測試代幣並記錄使用狀態。這讓優惠驗證直接決定實際付款金額，也避免「先開出多張折扣訂單，之後才標記已使用」的競態問題。

鏈上紀錄是公開的。即使不放個人資料，錢包與特定優惠活動的關聯仍可能被觀察到；MVP 應避免在公開欄位直接寫「Uber One 會員」，並在產品介面說明這項隱私取捨。

## 黑客松最小可行版本

> **「想從 Uber One 改用 imFoodie？RivalSwitch 讓顧客在不交出整張帳單的情況下證明會員資格；付款合約在鏈上查驗一次性優惠，並立即以轉換價完成交易。」**

示範外送平台 imFoodie 向 Uber One 會員（含試用）提供三個月會員方案轉換價。網站有方案展示、資格驗證、鏈上憑證與結帳流程。

**Demo：**
1. 未驗證時顯示 imFoodie 會員方案原價。
2. 用真實的 Uber One 帳號產生 TLSNotary 證明；試用會員也符合資格，一般非會員帳號不符合。
3. RivalSwitch 驗證通過後，在測試鏈發行一次性優惠憑證；畫面顯示憑證與轉換優惠價。
4. 顧客用錢包在 imFoodie 結帳，合約在**同一筆交易**查驗優惠並收取測試代幣。
5. 成功後畫面顯示購買交易與憑證已兌領；再次嘗試使用同一憑證時，合約拒絕第二筆優惠。

這個 Demo 的核心成果是：鏈上結帳服務接入 RivalSwitch 的查驗與兌領介面後，就能在付款交易中套用資格優惠。

**下一個技術里程碑：** 由會員在瀏覽器重新產生一次證明，確認 verifier webhook、issuer、Sepolia 憑證與 0.1 sepUSDC 結帳全部跑通。之後強化 verifier 對受證明欄位實際 JSON 路徑的獨立檢查。[TLSNotary plugin 文件](https://tlsnotary.org/docs/extension/plugins/)

>若黑客松期間無法接通 Uber 的會員資料，可用團隊自行建立的「模擬 Uber One 會員資料站」作為**替代示範資料源**，展示 TLSNotary 證明、鏈上資格與結帳。
