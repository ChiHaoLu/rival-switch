# RivalSwitch

[![Test](https://github.com/ChiHaoLu/rival-switch/actions/workflows/test.yml/badge.svg)](https://github.com/ChiHaoLu/rival-switch/actions/workflows/test.yml)

證明你是競品會員，領取一次性轉換優惠。目前的活動是 **Uber One 會員（含試用）以 0.1 sepUSDC 購買 imFoodie 三個月會員**，在 Sepolia 測試網運作。

流程：TLSNotary 證明 → 本機 verifier → issuer 核對並簽發優惠券 → 一筆交易完成付款與兌換。

- [Demo Video](https://drive.google.com/file/d/1GzVySuplNF1IM5uvSw118yKYOqVgll8Y/view?usp=sharing)（舊版流程）
- [產品概念](PROJECT.md)
- [證明方式與信任界線](TLSNOTARY.md)

## 1. 準備環境

以 **macOS + Docker Desktop** 為準，需要：

- Node.js 22.17.0（見 `.node-version`）、Git、Python 3、[Foundry](https://getfoundry.sh/)。
- Docker Desktop（保持執行）、Chrome、支援 Sepolia 的瀏覽器錢包。
- 可登入的 Uber One 帳號。
- 部署用的測試錢包，要有 Sepolia ETH；使用者錢包另需 Sepolia ETH 和至少 **0.1 sepUSDC**（[Circle 水龍頭](https://faucet.circle.com/)）。兩者可以是同一個。

```sh
git clone https://github.com/ChiHaoLu/rival-switch.git
cd rival-switch
npm ci
```

把固定版本的 TLSNotary 擴充功能放到不進 Git 的 `.local/`：

```sh
mkdir -p .local
git clone https://github.com/tlsnotary/tlsn-extension.git .local/tlsn-extension
cd .local/tlsn-extension
git checkout d44623434d04ad00d7b1f8da9712cbc10cd0e99c
npm ci --workspace=extension --workspace=@tlsn/plugin-sdk --workspace=@tlsn/common --workspace=@tlsn/plugins --include-workspace-root=false --ignore-scripts
npm run build
cd ../..
```

在 Chrome 開啟 `chrome://extensions`，啟用「開發人員模式」→「載入未封裝項目」，選擇 `.local/tlsn-extension/packages/extension/build`。若已裝其他版本的 TLSNotary，先停用。

## 2. 設定與部署（首次執行）

```sh
cp .env.example .env.local
```

在 `.env.local` 填入 Alchemy Sepolia API key 和測試錢包私鑰。這把私鑰用來部署合約和簽發優惠券，**不要使用正式資產錢包，也不要提交 `.env.local`**。

```sh
npm run deploy
npm run verify
npm run verifier:config
npm run build
```

`npm run deploy` 產生 `web/deployment.json`；`npm run verifier:config` 產生 webhook 密鑰、nullifier 密鑰和 verifier 設定。這些檔案都不進 Git。

> **從舊版升級：**優惠券改成鏈下簽章，合約介面不同，必須重新執行上面四個指令。

## 3. 啟動服務

啟動 verifier（首次建置映像可能需要數分鐘）：

```sh
RIVALSWITCH_VERIFIER_CONFIG="$PWD/.local/verifier-config.yaml" docker compose \
  -f .local/tlsn-extension/packages/demo/docker-compose.yml \
  -f docker-compose.verifier.yml \
  up -d --build --no-deps verifier
```

在兩個終端機分別執行並保持開啟：

```sh
npm run issuer
```

```sh
npm run serve
```

| 服務 | 網址 | 預期回應 |
| --- | --- | --- |
| Verifier | http://127.0.0.1:7047/health | `ok` |
| Issuer | http://127.0.0.1:4174/health | `"ok": true` |
| 網站 | http://127.0.0.1:4173 | RivalSwitch |

## 4. 完成一次驗證與結帳

1. 在 Chrome 開啟網站，錢包切到 **Ethereum Sepolia（11155111）** 並連接。
2. 點「證明 Uber One 並領取優惠」，簽署這次申請。
3. 在 TLSNotary 授權視窗選擇逐次確認揭露內容，再於新視窗登入 Uber Eats，進入 **Uber One 會員頁**。
4. 會員資料就緒後，點「產生會員證明」。檢查揭露摘要，再點 **Approve**。
5. 回到 RivalSwitch，等待出現「優惠券已領取，可以使用了」。這一步不需要 gas。
6. 點「使用優惠券結帳」→「支付 0.1 sepUSDC」，簽署付款授權並確認一筆交易。

優惠券簽發後一小時到期。錢包不支援簽名授權時，網站會改用「核准＋付款」兩筆交易。

## 重複 Demo

```sh
npm run demo:reset
npm run demo:reset -- --wallet 0xADDRESS
```

第一行重設 `.env.local` 私鑰對應的錢包，第二行重設指定錢包。重設後舊優惠券永久失效，重新整理網站就能再領一次。只有合約的 issuer 能執行，而且只能在 Sepolia 或本機鏈使用。已支付的 USDC 和 gas 不會退回。

## 新增競品活動

1. 仿照 [`campaigns/uber-one.mjs`](campaigns/uber-one.mjs) 新增設定檔：會員頁請求、要揭露的 JSON 欄位、優惠價。
2. 在 [`campaigns/index.mjs`](campaigns/index.mjs) 加入清單。格式錯誤會在載入時直接報錯。
3. 重新執行第 2 節的部署指令，並重啟 verifier 與 issuer。

plugin、issuer 核對規則、verifier 設定、合約價格和網站都讀同一份設定。有兩個以上活動時，網站會出現選單。

## 測試

```sh
npm test
```

包含 JavaScript 測試、合約測試，以及在獨立 Anvil 鏈上的端到端測試（部署 → 簽發 → 結帳 → 重設）。端到端測試使用虛構的 transcript 代替真實的 TLSNotary 證明，不會連到 Uber 或 Sepolia，也不會動到你的部署設定。

## 排錯

- **找不到會員請求：**在擴充功能開啟的 Uber Eats 視窗重新整理 Uber One 頁。
- **`RESPONSE_FIELDS` 錯誤：**Uber 的回應沒有會員欄位。確認帳號有 Uber One 資格；如果資格正常，可能是 Uber 改了回應格式。
- **無法核發：**看 `npm run issuer` 的輸出和 verifier 日誌。證明通過後遇到 RPC 故障或重啟 issuer，會自動接續，不必重新證明。
- **「這個會員資格已兌換過」：**同一資格只能兌換一次；Demo 時可用 `npm run demo:reset`。
- **Issuer key 不符：**合約綁定另一把私鑰，用自己的 `.env.local` 重新執行 `npm run deploy`。
- **埠號被占用：**先停止舊的 4173／4174／7047 服務。Compose 顯示未設定 EAS 變數的警告不影響本流程。

本專案只適合測試網展示，限制見 [TLSNOTARY.md](TLSNOTARY.md#信任界線)。

## 授權

[MIT](LICENSE)
