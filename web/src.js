import { waitForIssuedClaim, recoverIssuedClaim } from './claim-sync.mjs';
import { BrowserProvider, Contract, formatUnits } from 'ethers';
import uberOnePluginCode from '../plugins/uber-one-discovery.tlsn';
import { readVoucherState, retryVoucherRead, VoucherSyncPending } from './voucher-state.mjs';

const registryAbi = [
  'function issueDemo(bytes32 campaignId) returns (bytes32)',
  'function isEligible(bytes32 uid,address recipient,bytes32 campaignId) view returns (bool)',
  'function vouchers(bytes32 uid) view returns (bytes32 campaignId,address recipient,bytes32 nullifier,uint64 expiresAt,bool issued)',
  'function usedNullifiers(bytes32 campaignId,bytes32 nullifier) view returns (bool)',
  'function isReset(bytes32 uid) view returns (bool)',
  'event VoucherIssued(bytes32 indexed uid,bytes32 indexed campaignId,address indexed recipient,bytes32 nullifier,uint64 expiresAt)',
];
const tokenAbi = [
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address,address) view returns (uint256)',
  'function approve(address,uint256) returns (bool)',
];
const checkoutAbi = [
  'function buyWithOffer(bytes32 uid)',
  'function buyRegular()',
  'function offerPrice() view returns (uint256)',
  'function regularPrice() view returns (uint256)',
];

const state = { config: null, wallet: null, provider: null, signer: null, registry: null, token: null, checkout: null, uid: null, eligible: false, balance: null, purchased: false, busy: false, tlsnPending: false, tlsnJson: null, tlsnDiagnostic: null, tlsnBaselineStatus: Number(sessionStorage.getItem('rivalswitch:tlsn-http-status')) || null, tlsnVersion: null, toast: null, error: false };
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const ISSUER_API = 'http://127.0.0.1:4174';
const app = document.querySelector('#app');
state.voucherStatus = 'none';
state.voucherExpiresAt = null;
state.voucherReset = false;
state.claimStatus = null;
const short = (value) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : '—';
const escaped = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function notify(message, error = false) {
  state.toast = message;
  state.error = error;
  render();
  window.setTimeout(() => { if (state.toast === message) { state.toast = null; render(); } }, 5200);
}

function revealedStringField(results, name) {
  const values = (results || []).filter((item) => item.type === 'RECV' && item.part === 'BODY').flatMap((item) => {
    try {
      const parsed = JSON.parse(`{${item.value}}`);
      return Object.keys(parsed).length === 1 && typeof parsed[name] === 'string' ? [parsed[name]] : [];
    } catch { return []; }
  });
  return values.length === 1 ? values[0] : null;
}

async function issuerApi(path, body) {
  let response;
  try {
    response = await fetch(`${ISSUER_API}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
  } catch {
    throw new Error('本機核發服務未啟動；請先執行 npm run issuer。');
  }
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || '本機核發服務失敗。');
    error.status = response.status;
    throw error;
  }
  return data;
}

async function run(action) {
  if (state.busy) return;
  state.busy = true;
  render();
  try { await action(); }
  catch (error) { notify(error.shortMessage || error.reason || error.message || '操作失敗', true); }
  finally { state.busy = false; render(); }
}

async function refresh({ confirmationTxHash = null } = {}) {
  if (!state.wallet) return;
  // Look up the current claim before checking the chain: the saved UID may
  // still be absent or point to an older voucher after a demo reset.
  if (state.config.demo === false) {
    const claimId = localStorage.getItem(`rivalswitch:claim:${state.config.registry}:${state.wallet}`);
    if (claimId) {
      try {
        const claim = await recoverIssuedClaim({ readClaim: () => issuerApi(`/claims/${claimId}`), currentUid: state.uid });
        state.claimStatus = claim.status;
        if (claim.changed) {
          state.uid = claim.uid;
          state.voucherReset = false;
          localStorage.setItem(`rivalswitch:${state.config.registry}:${state.wallet}`, claim.uid);
          confirmationTxHash = claim.txHash;
        }
      } catch (error) {
        if (error.status === 404) {
          state.claimStatus = 'expired';
          localStorage.removeItem(`rivalswitch:claim:${state.config.registry}:${state.wallet}`);
        }
        // A cached voucher remains readable if the issuer is offline.
      }
    }
  }
  if (state.uid) {
    state.voucherStatus = 'checking';
    state.eligible = false;
    render();
  }
  let snapshot;
  try {
    snapshot = await retryVoucherRead(async () => {
      const receipt = confirmationTxHash ? await state.provider.getTransactionReceipt(confirmationTxHash) : null;
      if (confirmationTxHash && !receipt) throw new VoucherSyncPending('Wallet node has not indexed the transaction yet.');
      if (receipt && receipt.status !== 1) throw new Error('Transaction failed.');
      const blockTag = Math.max(await state.provider.getBlockNumber(), receipt?.blockNumber || 0);
      const [balance, voucher] = await Promise.all([
        state.token.balanceOf(state.wallet, { blockTag }),
        state.uid ? readVoucherState({
          registry: state.registry, uid: state.uid, wallet: state.wallet,
          campaignId: state.config.campaignId, resettable: state.config.resettable,
          blockTag, nowSeconds: Date.now() / 1000,
        }) : { status: 'none', eligible: false, expiresAt: null },
      ]);
      return { balance, ...voucher };
    }, { attempts: confirmationTxHash ? 10 : 1 });
  } catch {
    state.eligible = false;
    if (state.uid) state.voucherStatus = 'unconfirmed';
    render();
    throw new Error('鏈上狀態尚未同步完成，請稍後按「重新查驗優惠券」。');
  }
  state.balance = formatUnits(snapshot.balance, 6);
  state.eligible = snapshot.eligible;
  if (snapshot.status === 'reset') {
    localStorage.removeItem(`rivalswitch:${state.config.registry}:${state.wallet}`);
    if (!['awaiting-proof', 'issuing'].includes(state.claimStatus)) {
      localStorage.removeItem(`rivalswitch:claim:${state.config.registry}:${state.wallet}`);
      state.claimStatus = null;
    }
    state.uid = null;
    state.eligible = false;
    state.voucherStatus = 'none';
    state.voucherExpiresAt = null;
    state.voucherReset = true;
    state.purchased = false;
    state.tlsnJson = null;
    state.tlsnDiagnostic = null;
    render();
    return;
  }
  state.voucherExpiresAt = snapshot.expiresAt;
  state.voucherStatus = snapshot.status;
  state.purchased = state.voucherStatus === 'used';
  render();
}

async function connect() {
  if (!window.ethereum) throw new Error('請先安裝支援 EVM 的瀏覽器錢包。');
  await window.ethereum.request({ method: 'eth_requestAccounts' });
  const provider = new BrowserProvider(window.ethereum);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(state.config.chainId)) {
    throw new Error('請將錢包切換至 Ethereum Sepolia 測試網（Chain ID 11155111）。');
  }
  state.provider = provider;
  state.signer = await provider.getSigner();
  state.wallet = await state.signer.getAddress();
  state.registry = new Contract(state.config.registry, registryAbi, state.signer);
  state.token = new Contract(state.config.token, tokenAbi, state.signer);
  state.checkout = new Contract(state.config.checkout, checkoutAbi, state.signer);
  state.uid = localStorage.getItem(`rivalswitch:${state.config.registry}:${state.wallet}`);
  state.claimStatus = null;
  await refresh();
  notify('錢包已連接 Sepolia 測試網。');
}

async function demoIssue() {
  const tx = await state.registry.issueDemo(state.config.campaignId);
  notify('Sepolia 測試資格正在寫入鏈上…');
  const receipt = await tx.wait();
  const event = receipt.logs.map((log) => { try { return state.registry.interface.parseLog(log); } catch { return null; } }).find((log) => log?.name === 'VoucherIssued');
  if (!event) throw new Error('交易成功，但找不到優惠憑證事件。');
  state.uid = event.args.uid;
  localStorage.setItem(`rivalswitch:${state.config.registry}:${state.wallet}`, state.uid);
  await refresh();
  notify('已領取 Sepolia 測試優惠資格。');
}

async function proveUberOne(mode = 'Mpc', diagnosticOnly = false, errorBodyDiagnostic = false, claimId = null) {
  if (typeof window.tlsn?.execCode !== 'function') {
    throw new Error('請用已安裝 TLSNotary 擴充功能的 Chrome／Edge 開啟此網站。');
  }
  state.tlsnPending = true;
  state.tlsnJson = null;
  state.tlsnDiagnostic = null;
  state.tlsnVersion = window.tlsn.version || null;
  notify('請在授權視窗同意，然後於新開的 Uber Eats 視窗進入 Uber One 會員頁。');
  try {
    const marker = 'const DIAGNOSTIC_ONLY = false;';
    const bodyMarker = 'const ERROR_BODY_DIAGNOSTIC = false;';
    if (diagnosticOnly && !uberOnePluginCode.includes(marker)) throw new Error('TLSNotary 診斷 plugin 版本不符。');
    if (errorBodyDiagnostic && !uberOnePluginCode.includes(bodyMarker)) throw new Error('TLSNotary 錯誤回應 plugin 版本不符。');
    let pluginCode = diagnosticOnly ? uberOnePluginCode.replace(marker, 'const DIAGNOSTIC_ONLY = true;') : uberOnePluginCode;
    if (errorBodyDiagnostic) pluginCode = pluginCode.replace(bodyMarker, 'const ERROR_BODY_DIAGNOSTIC = true;');
    const result = await window.tlsn.execCode(pluginCode, {
      requestId: crypto.randomUUID(),
      sessionData: { mode, ...(claimId ? { claimId } : {}) },
    });
    if (result?.success === false) {
      state.tlsnDiagnostic = `${mode} · ${result.category || 'UNKNOWN'} · ${result.stage || 'UNKNOWN'}`;
      throw new Error(`會員驗證未完成（${state.tlsnDiagnostic}）。`);
    }
    const json = JSON.stringify(result, null, 2);
    if (!json) throw new Error('TLSNotary 流程結束，但沒有回傳可下載的結果。請檢查 verifier 記錄。');
    const rawStatus = result?.results?.find((item) => item.type === 'RECV' && item.part === 'STATUS_CODE')?.value;
    const statusMatch = String(rawStatus ?? '').match(/\b[1-5][0-9]{2}\b/);
    const httpStatus = statusMatch ? Number(statusMatch[0]) : null;
    if (errorBodyDiagnostic) {
      // The response may have changed between runs. Keep the full result only
      // when the replay actually returned 400; never present it as membership proof.
      state.tlsnJson = httpStatus === 400 ? json : null;
      state.tlsnBaselineStatus = httpStatus;
      if (httpStatus) sessionStorage.setItem('rivalswitch:tlsn-http-status', String(httpStatus));
      const body = String(result?.results?.find((item) => item.type === 'RECV' && item.part === 'BODY')?.value ?? '');
      const code = body.match(/"(?:errorCode|code)"\s*:\s*"([A-Z][A-Z0-9_-]{0,63})"/)?.[1];
      state.tlsnDiagnostic = `${mode} · HTTP_${httpStatus ?? 'UNKNOWN'} · ${code ? `錯誤代碼 ${code}` : '錯誤回應已揭露，請在私人裝置檢查 JSON'}`;
      notify(httpStatus === 400 ? '已取得 Uber 的 HTTP 400 回應；請下載結果，在私人裝置檢查錯誤原因。勿分享完整 JSON。' : `重送時 Uber 改回 HTTP ${httpStatus ?? '狀態不明'}；請勿分享這次揭露的回應內容。`, httpStatus !== 400);
    } else if (diagnosticOnly) {
      state.tlsnJson = json;
      state.tlsnBaselineStatus = httpStatus;
      if (httpStatus) sessionStorage.setItem('rivalswitch:tlsn-http-status', String(httpStatus));
      state.tlsnDiagnostic = `${mode} · HTTP_${httpStatus ?? 'UNKNOWN'} · 未檢查會員欄位`;
      notify(httpStatus === 200 ? 'Uber 回傳 HTTP 200；基礎證明完成，尚未證明會員。' : `基礎證明完成，但 Uber 回傳 HTTP ${httpStatus ?? '狀態不明'}；尚未取得會員資料。`, httpStatus !== 200);
    } else {
      state.tlsnJson = json;
      const member = revealedStringField(result?.results, 'membershipStatus');
      const brand = revealedStringField(result?.results, 'membershipBranding');
      const matched = httpStatus === 200 && member === 'MEMBER' && brand === 'UBER_ONE';
      state.tlsnDiagnostic = `${mode} · HTTP_${httpStatus ?? 'UNKNOWN'} · ${matched ? 'MEMBER_UBER_ONE' : 'MEMBERSHIP_UNCONFIRMED'}`;
      if (!claimId || state.claimStatus !== 'issued') notify(matched ? claimId
        ? '已揭露 MEMBER／UBER_ONE；本活動包含試用會員，正在等待本機 verifier 確認。'
        : `${mode} 測試已揭露 MEMBER／UBER_ONE；本活動包含試用會員。`
        : '已收到 TLSNotary 結果，但未確認 Uber One 會員欄位。', !matched);
      return matched;
    }
  } finally {
    state.tlsnPending = false;
  }
}

async function proveAndIssue() {
  if (!state.wallet || state.config?.demo !== false) throw new Error('請先連接 Sepolia 錢包。');
  const { claimId, message } = await issuerApi('/claims', { wallet: state.wallet });
  notify('請在錢包簽署這次申請的短效挑戰。');
  const signature = await state.signer.signMessage(message);
  await issuerApi(`/claims/${claimId}/authorize`, { signature });
  localStorage.setItem(`rivalswitch:claim:${state.config.registry}:${state.wallet}`, claimId);
  state.claimStatus = 'awaiting-proof';
  try {
    const claim = await waitForIssuedClaim({
      readClaim: () => issuerApi(`/claims/${claimId}`),
      startProof: () => proveUberOne('Proxy', false, false, claimId),
      onStatus: status => {
        if (state.claimStatus === status) return;
        state.claimStatus = status;
        render();
      },
    });
    state.claimStatus = 'issued';
    state.uid = claim.uid;
    state.voucherReset = false;
    localStorage.setItem(`rivalswitch:${state.config.registry}:${state.wallet}`, claim.uid);
    await refresh({ confirmationTxHash: claim.txHash });
    notify('Uber One 會員優惠資格已核發到你的 Sepolia 錢包。');
  } finally {
    state.tlsnPending = false;
  }
}

function downloadTlsnResult() {
  if (!state.tlsnJson) return;
  const url = URL.createObjectURL(new Blob([state.tlsnJson], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'rivalswitch-tlsnotary-test-result.json';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function buy(discounted) {
  const price = await state.checkout[discounted ? 'offerPrice' : 'regularPrice']();
  const balance = await state.token.balanceOf(state.wallet);
  if (balance < price) throw new Error('sepUSDC 不足，請先到 Circle 測試網水龍頭領取。');
  const allowance = await state.token.allowance(state.wallet, state.config.checkout);
  if (allowance < price) {
    notify('請先在錢包核准這筆 sepUSDC 付款。');
    await (await state.token.approve(state.config.checkout, price)).wait();
  }
  const tx = discounted ? await state.checkout.buyWithOffer(state.uid) : await state.checkout.buyRegular();
  notify('結帳交易正在確認…');
  await tx.wait();
  state.purchased = true;
  await refresh({ confirmationTxHash: tx.hash });
  notify(`已完成${discounted ? '轉換優惠' : '一般價格'}結帳。`);
}

function button(id, label, kind = 'primary', disabled = false) {
  return `<button id="${id}" class="button ${kind}" ${disabled || state.busy ? 'disabled' : ''}>${label}</button>`;
}

function tlsnPanel() {
  if (state.config?.demo === false) {
    if (state.uid) {
      const available = state.voucherStatus === 'available';
      const used = state.voucherStatus === 'used';
      const expired = state.voucherStatus === 'expired';
      const checking = state.voucherStatus === 'checking' || state.voucherStatus === 'none';
      const unconfirmed = state.voucherStatus === 'unconfirmed';
      const title = available ? '優惠券已領取，可以使用了' : used ? '優惠券已兌換，結帳完成' : expired ? '這張優惠券已到期' : checking ? '正在確認優惠券狀態' : unconfirmed ? '優惠券已核發，等待鏈上同步' : '優惠券目前無法使用';
      const badge = available ? '可使用・尚未兌換' : used ? '已使用' : expired ? '已到期' : checking ? '查驗中' : unconfirmed ? '等待同步' : '需重新查驗';
      const expiry = state.voucherExpiresAt ? new Date(state.voucherExpiresAt * 1000).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : null;
      return `<section class="voucher-card ${available ? 'is-available' : ''}" aria-labelledby="voucher-heading" role="status">
        <div class="voucher-header"><span class="voucher-kicker">你的 imFoodie 轉換優惠</span><span class="voucher-badge">${badge}</span></div>
        <div class="voucher-body"><span class="voucher-check" aria-hidden="true">${available || used ? '✓' : '—'}</span><div><h3 id="voucher-heading">${title}</h3><p>${available ? 'Uber One 會員驗證成功。優惠券已存入你的錢包，現在就能以專屬價格結帳。' : used ? '本次優惠已使用，無法再次兌換。' : checking ? '正在讀取鏈上狀態，請稍候。' : unconfirmed ? '錢包節點尚未同步最新交易，請稍後重新查驗，無須再次驗證 Uber One。' : '請重新查驗鏈上狀態，確認這張優惠券的使用資格。'}</p></div></div>
        <div class="voucher-offer"><div><span class="voucher-label">imFoodie 三個月會員</span><div class="voucher-price">${escaped(state.config.offerPrice)} <span>sepUSDC</span><s>${escaped(state.config.regularPrice)} sepUSDC</s></div></div><div class="voucher-action">${available ? button('go-checkout', '使用優惠券結帳 →', 'primary') : expired ? button('prove-and-issue', '重新驗證並領取優惠', 'primary') : button('voucher-refresh', '重新查驗優惠券', 'ghost')}</div></div>
        <div class="voucher-details"><span>憑證 ${escaped(short(state.uid))}</span><span>${expiry ? `有效至 ${escaped(expiry)}（台北時間）` : '資格以鏈上狀態為準'}</span></div>
      </section>`;
    }
    return `<section class="tlsn-panel" aria-labelledby="tlsn-heading">
      <div class="tlsn-copy">
        <div class="proof-heading"><div class="eyebrow">02 / Membership verification</div><span class="tag">TLSNotary</span></div>
        <h3 id="tlsn-heading">驗證 Uber One 會員資格</h3>
        <p>${state.tlsnPending ? '請在新開啟的 Uber Eats 視窗進入 Uber One 會員頁，待會員資料就緒後，按下「產生會員證明」。' : '驗證你的 Uber One 會員資格，領取 imFoodie 專屬轉換優惠。透過 TLSNotary 只分享必要的會員狀態，無須提供帳單或登入資訊。試用會員亦適用。'}</p>
        <p class="tlsn-result">${!state.wallet ? '請先連接 Sepolia 錢包，再開始驗證。' : state.claimStatus === 'issuing' ? '會員證明已通過，優惠券正在寫入 Sepolia；完成後會自動顯示。' : state.claimStatus === 'awaiting-proof' ? '正在等待會員證明；網站會自動追蹤核發結果，請保留此頁。' : state.voucherReset ? '優惠券已由管理員重設。請重新驗證 Uber One，領取這次展示的新優惠券。' : '驗證完成後，優惠資格將核發至你的錢包，可於結帳時使用一次。'}</p>
        ${state.tlsnDiagnostic ? `<p class="tlsn-result">上次結果：${escaped(state.tlsnDiagnostic)}</p>` : ''}
      </div>
      <div class="tlsn-actions">
        ${button('prove-and-issue', state.uid && state.eligible ? '優惠資格已核發' : '證明 Uber One 並領取優惠', 'primary', !state.wallet || state.tlsnPending || Boolean(state.uid && state.eligible))}
        ${state.tlsnJson ? button('download-tlsn', '下載驗證紀錄', 'ghost') : ''}
      </div>
    </section>`;
  }
  const status = state.tlsnBaselineStatus;
  const pending = state.tlsnPending;
  const next = status === 400
    ? button('prove-uber-proxy', '下一步：重新檢查 HTTP 狀態', 'primary', pending)
    : status === 200
      ? button('prove-uber-proxy-full', '驗證會員狀態', 'primary', pending)
      : button('prove-uber-proxy', '第一步：檢查 Uber 回應', 'primary', pending);
  const guidance = pending
    ? '請在新開啟的 Uber Eats 視窗進入 Uber One 會員頁，待會員資料就緒後，按下「產生會員證明」。'
    : status === 400
      ? '上次是 Cloudflare 400。已補上 TLSNotary 範例使用的 HTTP 標頭；下一步先重新檢查狀態。'
      : status === 200
        ? '已連接 Uber Eats，請繼續驗證 Uber One 會員狀態。'
        : '先檢查 Uber 對 TLSNotary 重送請求的回應狀態。';
  return `<section class="tlsn-panel" aria-labelledby="tlsn-heading">
    <div class="tlsn-copy">
      <div class="proof-heading"><div class="eyebrow">02 / Membership verification</div><span class="tag">TLSNotary</span></div>
      <h3 id="tlsn-heading">驗證 Uber One 會員資格</h3>
      <p class="tlsn-guidance">${guidance}</p>
      ${status === 400 ? '<p class="tlsn-warning">目前沒有 Uber 會員資料；Cloudflare 的錯誤頁未提供更詳細的原因。此檢查只揭露方法、路徑與 HTTP 狀態。</p>' : ''}
      ${state.tlsnDiagnostic ? `<p class="tlsn-result">上次結果：${escaped(state.tlsnDiagnostic)}</p>` : ''}
      ${state.tlsnJson ? '<p class="tlsn-result">結果 JSON 可能含私人資料，請只保存在自己的裝置。</p>' : ''}
    </div>
    <div class="tlsn-actions">
      ${next}
      ${state.tlsnJson ? button('download-tlsn', '下載這次的結果 JSON', 'ghost') : ''}
      <details class="tlsn-advanced"><summary>開發者診斷</summary>
        <div class="tlsn-advanced-actions">
          ${status === 200 ? button('prove-uber-proxy', '重新檢查 HTTP 狀態', 'ghost', pending) : ''}
          ${button('prove-uber', '測試 MPC 證明', 'ghost', pending)}
        </div>
      </details>
    </div>
  </section>`;
}

function render() {
  const deployed = Boolean(state.config);
  const connected = Boolean(state.wallet);
  const offerPrice = state.config?.offerPrice || '0.1';
  const regularPrice = state.config?.regularPrice || '0.15';
  const balance = state.balance === null ? '—' : `${Number(state.balance).toLocaleString()} sepUSDC`;
  app.innerHTML = `
    <div class="shell" id="overview">
      <header class="topbar">
        <a class="brand" href="#overview" aria-label="RivalSwitch 首頁"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 36 36"><rect x="5" y="11" width="26" height="20" rx="5"/><path d="M12 19h12m-5-5 5 5-5 5M10 6h16"/></svg></span>RivalSwitch<span class="brand-dot">.</span></a>
        <nav class="navigation" aria-label="主要導覽"><a href="#membership"><span aria-hidden="true">◎</span> 會員驗證</a><a href="#how-it-works"><span aria-hidden="true">◇</span> 使用流程</a></nav>
        <div class="top-actions"><span class="network"><span class="network-dot"></span> Ethereum Sepolia</span><button id="connect" class="wallet" ${!deployed || state.busy ? 'disabled' : ''}>${connected ? escaped(short(state.wallet)) : '連接錢包'}</button></div>
      </header>
      <main>
        <section class="hero" aria-labelledby="hero-title">
          <span class="hero-symbol symbol-one" aria-hidden="true">◇</span><span class="hero-symbol symbol-two" aria-hidden="true">↗</span><span class="hero-symbol symbol-three" aria-hidden="true">✧</span>
          <div class="hero-pill">VERIFIED MEMBERSHIP. A BETTER SWITCH.</div>
          <h1 id="hero-title" lang="en">Your membership.<br />A <span class="accent">better switch.</span></h1>
          <p class="hero-subtitle">你的會員資格，值得更好的選擇。</p>
          <p class="intro">用 Uber One 會員資格，開啟 imFoodie 專屬轉換優惠。<br class="desktop-break" />只分享必要的會員狀態，讓優惠跟著你走。</p>
        </section>
        <div class="switch-workspace" id="membership">
          <section class="offer-card" aria-labelledby="offer-heading">
            <div class="offer-top"><div class="eyebrow">01 / Your next membership</div><span class="offer-badge">轉換專屬</span></div>
            <div class="offer-identity"><div><div class="offer-logo" id="offer-heading">im<em>Foodie</em><span class="brand-dot">.</span></div><p>讓下一份會員，多一個好選擇。</p></div><span class="offer-icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M13 10v28m-6-28v9a6 6 0 0 0 12 0v-9M34 38V10c-7 3-8 15 0 15"/></svg></span></div>
            <div class="offer-title">三個月會員方案</div>
            <div class="price-row"><span class="price">${escaped(offerPrice)}</span><span class="price-unit">sepUSDC</span><span class="old-price">${escaped(regularPrice)} sepUSDC</span></div>
            <div class="offer-route"><span class="source-mark" aria-hidden="true">U</span><span>Uber One</span><span class="route-arrow" aria-hidden="true">→</span><span>imFoodie</span></div>
            <ul class="offer-benefits"><li>Uber One 會員適用，包含試用會員</li><li>優惠資格綁定錢包，一次兌換</li><li>付款與兌領於同一筆交易完成</li></ul>
            <div class="offer-foot"><span aria-hidden="true">◇</span><span>以 Sepolia USDC 體驗完整轉換流程。<br />這是示範方案，測試幣沒有貨幣價值。</span></div>
          </section>
          <div class="proof-slot">${tlsnPanel()}</div>
        </div>
        <div class="feature-line" aria-label="RivalSwitch 核心特色"><span><i aria-hidden="true">◎</i> 只揭露必要會員資訊</span><span><i aria-hidden="true">◇</i> 不需提供完整帳單</span><span><i aria-hidden="true">↗</i> 一次性鏈上優惠</span></div>
        <div class="notice">${!deployed ? 'Sepolia 合約尚未部署，請依 README 完成設定。' : state.config.demo ? '目前使用公開的 Sepolia 示範資格，不代表 Uber One 會員。' : '本示範接受 Uber One 會員（含試用）。優惠券核發與付款均在 Ethereum Sepolia 測試網進行。'}</div>
        <div class="section-top" id="how-it-works"><div><div class="eyebrow">One step closer</div><h2>三步完成轉換</h2></div><div class="section-note">驗證會員、領取優惠，再為下一個選擇結帳。</div></div>
        <section class="steps">
          <article class="step ${state.uid ? 'ready' : ''}"><div class="step-index"><span class="step-number">01</span><span>${state.uid ? '已核發' : '待核發'}</span></div><h3>領取優惠資格</h3><p>${state.config?.demo === false ? '本機 verifier 確認 Uber 回應標示 MEMBER／UBER_ONE 後，由核發服務把一次性資格寫入鏈上。' : '目前是公開的 Sepolia 示範憑證，不代表 Uber One 會員。'}</p>${state.uid ? `<div class="step-data">憑證 ${escaped(short(state.uid))}</div>` : ''}${state.config?.demo === false ? '' : button('issue', state.uid && state.eligible ? '重新核發測試資格' : '領取 Sepolia 測試資格', 'secondary', !connected)}</article>
          <article class="step ${state.eligible ? 'ready' : ''}"><div class="step-index"><span class="step-number">02</span><span>${state.eligible ? '可使用' : state.voucherStatus === 'used' ? '已兌換' : state.voucherStatus === 'expired' ? '已到期' : state.claimStatus === 'issuing' ? '核發中' : '待查驗'}</span></div><h3>鏈上查驗優惠</h3><p>結帳合約查驗活動、錢包、期限與是否已兌領。同一優惠資格只能使用一次。</p><div class="step-data">${state.eligible ? `資格有效 · 優惠價 ${escaped(offerPrice)} sepUSDC` : state.voucherStatus === 'used' ? '優惠券已兌換' : state.voucherStatus === 'expired' ? '優惠券已到期' : '資格尚未就緒'}</div>${button('refresh', '重新查驗鏈上狀態', 'ghost', !connected)}</article>
          <article id="checkout-step" class="step ${state.purchased ? 'ready' : ''}"><div class="step-index"><span class="step-number">03</span><span>${state.purchased ? '已完成' : '待付款'}</span></div><h3>以優惠價結帳</h3><p>付款與消耗優惠資格在同一筆交易中完成。交易失敗時，資格仍可使用。</p><div class="step-data">錢包餘額：${escaped(balance)}</div>${button('buy', state.purchased ? '已完成結帳' : `支付 ${offerPrice} sepUSDC`, 'primary', !connected || !state.eligible)}</article>
        </section>
        <section class="bottom-grid"><div class="panel"><h3>從私人資料到可用優惠</h3><p>RivalSwitch 將跨平台資格轉成商家能查驗的鏈上憑證。這個開發版本先完成合約核發、查驗、防重複兌領與付款的端到端流程。</p><div class="flow"><span>網站資料</span><b>→</b><span>鏈下驗證者</span><b>→</b><span>優惠憑證</span><b>→</b><span>imFoodie 結帳</span></div></div><div class="panel"><h3>付款資產</h3><div class="metric"><span>Sepolia USDC</span><strong>${escaped(balance)}</strong></div><div class="metric"><span>優惠憑證</span><strong>${state.uid ? escaped(short(state.uid)) : '尚無'}</strong></div><div class="metric"><span>合約狀態</span><strong>${deployed ? '已部署' : '尚未部署'}</strong></div><a class="faucet-link" href="https://faucet.circle.com/" target="_blank" rel="noopener noreferrer">前往 Circle 水龍頭領取 sepUSDC ↗</a></div></section>
        <footer><a class="footer-brand" href="#overview">↗ RivalSwitch<span>VERIFIED MEMBERSHIP. A BETTER SWITCH.</span></a><p>Sepolia 測試版 · ${state.config?.demo === false ? '試用會員亦符合資格' : '目前使用公開示範資格'}<br />鏈上錢包與優惠兌領紀錄為公開資訊。</p><a class="back-top" href="#overview">回到頂端 ↑</a></footer>
      </main>
      ${state.toast ? `<div class="toast ${state.error ? 'error' : ''}" role="status">${escaped(state.toast)}</div>` : ''}
    </div>`;
  app.querySelector('#connect')?.addEventListener('click', () => run(connect));
  app.querySelector('#issue')?.addEventListener('click', () => run(demoIssue));
  app.querySelector('#prove-and-issue')?.addEventListener('click', () => run(proveAndIssue));
  app.querySelector('#prove-uber')?.addEventListener('click', () => run(() => proveUberOne('Mpc')));
  app.querySelector('#prove-uber-proxy')?.addEventListener('click', () => run(() => proveUberOne('Proxy', true)));
  app.querySelector('#prove-uber-proxy-error')?.addEventListener('click', () => run(() => proveUberOne('Proxy', true, true)));
  app.querySelector('#prove-uber-proxy-full')?.addEventListener('click', () => run(() => proveUberOne('Proxy')));
  app.querySelector('#download-tlsn')?.addEventListener('click', downloadTlsnResult);
  app.querySelector('#refresh')?.addEventListener('click', () => run(refresh));
  app.querySelector('#voucher-refresh')?.addEventListener('click', () => run(refresh));
  app.querySelector('#go-checkout')?.addEventListener('click', () => {
    app.querySelector('#checkout-step')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    app.querySelector('#buy')?.focus({ preventScroll: true });
  });
  app.querySelector('#buy')?.addEventListener('click', () => run(() => buy(true)));
}

render();
fetch('./deployment.json', { cache: 'no-store' }).then((response) => response.ok ? response.json() : null).then((config) => { state.config = config?.chainId === 11155111 && config?.token?.toLowerCase() === SEPOLIA_USDC.toLowerCase() && config?.offerPrice === '0.1' ? config : null; render(); }).catch(() => render());
window.ethereum?.on?.('accountsChanged', () => window.location.reload());
window.ethereum?.on?.('chainChanged', () => window.location.reload());

// Recover after returning from the extension, a background-tab pause, or a
// temporary RPC failure. Never start another proof or transaction here.
async function resumeVoucherSync() {
  if (!state.wallet || state.busy) return;
  const pending = ['awaiting-proof', 'issuing'].includes(state.claimStatus);
  if (!pending && state.voucherStatus !== 'unconfirmed') return;
  await run(refresh);
}
window.setInterval(resumeVoucherSync, 4000);
window.addEventListener('focus', resumeVoucherSync);
