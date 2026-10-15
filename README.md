# RivalSwitch

驗證 Uber One 會員資格，領取一次性優惠券，以 **0.1 sepUSDC** 購買 imFoodie 三個月會員。試用會員亦適用。

流程：TLSNotary（Proxy）→ 本機 verifier → issuer → Sepolia 優惠券 → 鏈上結帳。

- [Demo Video](https://drive.google.com/file/d/1GzVySuplNF1IM5uvSw118yKYOqVgll8Y/view?usp=sharing)

## 1. 準備環境

以下以 **macOS + Docker Desktop** 為準。先取得本專案，並安裝：

- Node.js 22.17.0、npm、Git、Python 3、[Foundry](https://getfoundry.sh/)。
- Docker Desktop（保持執行）、Chrome、支援 Sepolia 的瀏覽器錢包。
- 可登入的 Uber One 帳號；一般非會員帳號不符合資格。
- 核發錢包與使用者錢包都需要 Sepolia ETH；使用者錢包另需至少 **0.1 sepUSDC**（[Circle 水龍頭](https://faucet.circle.com/)）。兩者可使用同一個測試錢包。

從 `labs-poc` 根目錄開始。此子專案的 Node 版本由 `.node-version` 與 `moon.yml` 指定，獨立於 monorepo 的 Node 20；請先切換版本。

將固定版本的 TLSNotary 放在已忽略的 `.local/`，不納入公司 repo：

```sh
cd rival-switch
mkdir -p .local
git clone https://github.com/tlsnotary/tlsn-extension.git .local/tlsn-extension
cd .local/tlsn-extension
git checkout d44623434d04ad00d7b1f8da9712cbc10cd0e99c
npm ci --workspace=extension --workspace=@tlsn/plugin-sdk --workspace=@tlsn/common --workspace=@tlsn/plugins --include-workspace-root=false --ignore-scripts
npm run build
cd ../..
```

Chrome 開啟 `chrome://extensions`，啟用「開發人員模式」→「載入未封裝項目」，選擇 `rival-switch/.local/tlsn-extension/packages/extension/build`。若已裝其他 TLSNotary 版本，先停用，避免衝突。

## 2. 設定與部署（首次執行）

以下指令都在 `rival-switch` 目錄執行。

```sh
npm ci
cp .env.example .env.local
```

編輯 `.env.local`，填入自己的設定；已有此檔案時不要覆蓋：

```dotenv
ALCHEMY_SEPOLIA_API_KEY=你的_Alchemy_Sepolia_API_key
SEPOLIA_DEPLOYER_PRIVATE_KEY=0x你的測試錢包私鑰
```

這把私鑰同時用於部署及後續核發，需保留在本機；**不要使用正式資產錢包，也不要提交 `.env.local`**。不需要本專案作者的私鑰。

```sh
forge build
npm run deploy:verified
npm run verify:sepolia
npm run verifier:config
npm run build
```

部署會產生 `web/deployment.json`；設定指令會產生 webhook 密鑰與 `.local/verifier-config.yaml`。這些檔案不在 Git 中，每台新環境都需要產生。再次啟動時跳過本節，沿用原設定。

## 3. 啟動服務

啟動 verifier（首次建置 Docker 映像可能需要數分鐘）：

```sh
RIVALSWITCH_VERIFIER_CONFIG="$PWD/.local/verifier-config.yaml" docker compose \
  -f .local/tlsn-extension/packages/demo/docker-compose.yml \
  -f docker-compose.verifier.yml \
  up -d --build --no-deps verifier
```

終端機 A，保持執行：

```sh
npm run issuer
```

終端機 B，保持執行：

```sh
npm run serve
```

確認以下網址有回應，再開啟網站：

| 服務 | 網址 | 預期回應 |
| --- | --- | --- |
| Verifier | http://127.0.0.1:7047/health | `ok` |
| Issuer | http://127.0.0.1:4174/health | `"ok": true` |
| 網站 | http://127.0.0.1:4173 | RivalSwitch |

## 4. 完成一次驗證與結帳

1. 在 Chrome 開啟網站，錢包切換 **Ethereum Sepolia（11155111）**，連接錢包。
2. 點「證明 Uber One 並領取優惠」，簽署本次申請訊息。
3. TLSNotary 授權視窗選擇逐次確認資料揭露，再於新開啟的 Uber Eats 視窗登入並進入 **Uber One 會員頁**。
4. 浮層顯示會員資料就緒後，點「產生會員證明」。檢查揭露摘要，再點 **Approve**；Cookie／CSRF 的值保持隱藏。
5. 回到 RivalSwitch，等待鏈上核發，直到出現 **「優惠券已領取，可以使用了」及「可使用・尚未兌換」**。
6. 點「使用優惠券結帳」→「支付 0.1 sepUSDC」，依錢包提示核准 USDC 額度並確認付款。
7. 成功後顯示 **「優惠券已兌換，結帳完成」**；同一錢包在同一活動只能兌換一次。優惠券核發後一小時到期。

付款代幣是 Circle Sepolia USDC：`0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`（6 decimals）。原價 0.15、優惠價 0.1 sepUSDC，均為無貨幣價值的測試幣。

## 重複 Demo（admin）

```sh
npm run demo:reset
# 指定其他測試錢包：
npm run demo:reset -- --wallet 0xADDRESS
```

預設重設 `.env.local` 私鑰對應的錢包，只能由合約的 issuer 執行，且僅支援 Sepolia。重設後，舊券全部失效、已兌領限制清除；重新整理網站並連接同一錢包，即可重新驗證、領券、結帳。網站會自動清除被重設的本機優惠券紀錄。

鏈上歷史與付款紀錄會保留，不會退還已支付的 USDC 或 gas。保留原本 `.env.local` 的 nullifier secret，讓腳本能找到正確的兌領紀錄。舊版合約若不支援重設，先執行 `forge build`、`npm run deploy:verified` 並重啟 issuer；這是一次性的合約切換。

## 排錯與限制

- **找不到會員請求：**在擴充功能開啟的 Uber Eats 視窗重新整理 Uber One 頁。
- **無法核發：**確認兩個 health、`npm run issuer` 的輸出及 verifier 日誌；僅下載 JSON 不會發券。申請超過十分鐘或重啟 issuer 後，需從網站重新驗證。
- **Issuer key 不符：**目前合約綁定另一把核發私鑰；使用自己的 `.env.local` 重新執行 `npm run deploy:verified`，再重啟 issuer、重新整理網站。
- **埠號被占用：**先停止舊的 4173／4174／7047 服務。Compose 中未設定 EAS 變數的警告不影響本流程，僅啟動 verifier。
- **測試版界線：**目前 verifier 尚未獨立核對揭露欄位的 JSON 路徑，也無法阻止同一 Uber 帳號換錢包重領。僅用於 Sepolia 展示。

更多設計與除錯紀錄見 [TLSNOTARY.md](TLSNOTARY.md)。

從 monorepo 根目錄可執行 `npx moon run rival-switch:build`、`rival-switch:test`、`rival-switch:test-contracts`；也可依前述指令在子目錄獨立操作。
