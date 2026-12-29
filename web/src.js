import { BrowserProvider, Contract, formatUnits } from 'ethers';
import { campaigns } from '../campaigns/index.mjs';
import pluginTemplate from '../plugins/membership.tlsn';
import { checkoutAbi, registryAbi } from '../shared/voucher.mjs';
import { buyWithVoucher, tokenAbi } from './checkout.mjs';
import { waitForIssuedClaim } from './claim-sync.mjs';
import { buildPlugin } from './plugin.mjs';
import { readVoucherState, retryRead } from './voucher-state.mjs';

const ISSUER_API = 'http://127.0.0.1:4174';
const NETWORKS = { 11155111: 'Ethereum Sepolia', 31337: 'Anvil 本機鏈' };
const app = document.querySelector('#app');

const NO_VOUCHER = { claim: null, eligible: false, voucherStatus: 'none', voucherReset: false, claimStatus: null };
const state = {
  config: null, campaign: null, campaigns: [], wallet: null, provider: null, signer: null,
  registry: null, token: null, checkout: null, balance: null, busy: false,
  tlsnPending: false, tlsnJson: null, tlsnDiagnostic: null, toast: null, error: false,
  ...NO_VOUCHER,
};

const short = (value) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : '—';
const escaped = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const networkName = () => NETWORKS[state.config?.chainId] ?? NETWORKS[11155111];
const currency = () => state.config?.currency ?? 'sepUSDC';

// Saved per deployment, campaign and wallet.
const storageKey = (kind) => `rivalswitch:${kind}:${state.config.registry}:${state.campaign.slug}:${state.wallet}`;
const saved = {
  get voucher() {
    try { return JSON.parse(localStorage.getItem(storageKey('voucher'))); } catch { return null; }
  },
  set voucher(claim) {
    if (claim) localStorage.setItem(storageKey('voucher'), JSON.stringify(claim));
    else localStorage.removeItem(storageKey('voucher'));
  },
  get claimId() { return localStorage.getItem(storageKey('claim')); },
  set claimId(id) {
    if (id) localStorage.setItem(storageKey('claim'), id);
    else localStorage.removeItem(storageKey('claim'));
  },
};

function notify(message, error = false) {
  state.toast = message;
  state.error = error;
  render();
  window.setTimeout(() => { if (state.toast === message) { state.toast = null; render(); } }, 5200);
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
  catch (error) {
    const rejected = error?.code === 'ACTION_REJECTED';
    notify(rejected ? '已在錢包取消。' : error.shortMessage || error.reason || error.message || '操作失敗', true);
  }
  finally { state.busy = false; render(); }
}

function acceptClaim({ voucher, signature, uid }) {
  state.claim = { voucher, signature, uid };
  state.claimStatus = 'issued';
  state.voucherReset = false;
  saved.voucher = state.claim;
  saved.claimId = null;
}

// Picks up a voucher that was issued while this page was closed or waiting.
async function recoverClaim() {
  const claimId = saved.claimId;
  if (!claimId) return;
  try {
    const claim = await issuerApi(`/claims/${claimId}`);
    if (claim.status === 'issued') return acceptClaim(claim);
    state.claimStatus = claim.status;
    if (claim.status === 'error') saved.claimId = null;
  } catch (error) {
    if (error.status === 404) {
      state.claimStatus = null;
      saved.claimId = null;
    }
    // A saved voucher stays readable while the issuer is offline.
  }
}

async function refresh({ confirmationTxHash = null } = {}) {
  if (!state.wallet) return;
  await recoverClaim();
  if (state.claim) {
    state.voucherStatus = 'checking';
    state.eligible = false;
    render();
  }
  let snapshot;
  try {
    snapshot = await retryRead(async () => {
      const receipt = confirmationTxHash ? await state.provider.getTransactionReceipt(confirmationTxHash) : null;
      if (confirmationTxHash && !receipt) throw new Error('Wallet node has not indexed the transaction yet.');
      const blockTag = Math.max(await state.provider.getBlockNumber(), receipt?.blockNumber || 0);
      const [balance, voucher] = await Promise.all([
        state.token.balanceOf(state.wallet, { blockTag }),
        state.claim ? readVoucherState({ registry: state.registry, claim: state.claim, blockTag }) : { status: 'none', eligible: false },
      ]);
      return { balance, ...voucher };
    }, { attempts: confirmationTxHash ? 10 : 1 });
  } catch {
    if (state.claim) state.voucherStatus = 'unconfirmed';
    render();
    throw new Error('鏈上狀態尚未同步完成，請稍後按「重新查驗優惠券」。');
  }
  state.balance = formatUnits(snapshot.balance, 6);
  if (snapshot.status === 'reset' || snapshot.status === 'invalid') {
    saved.voucher = null;
    Object.assign(state, NO_VOUCHER, { claimStatus: state.claimStatus, voucherReset: snapshot.status === 'reset', tlsnJson: null, tlsnDiagnostic: null });
    if (state.claimStatus === 'issued') state.claimStatus = null;
  } else {
    state.eligible = snapshot.eligible;
    state.voucherStatus = snapshot.status;
  }
  render();
}

async function connect() {
  if (!window.ethereum) throw new Error('請先安裝支援 EVM 的瀏覽器錢包。');
  await window.ethereum.request({ method: 'eth_requestAccounts' });
  const provider = new BrowserProvider(window.ethereum);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(state.config.chainId)) {
    throw new Error(`請將錢包切換至 ${networkName()}（Chain ID ${state.config.chainId}）。`);
  }
  state.provider = provider;
  state.signer = await provider.getSigner();
  state.wallet = await state.signer.getAddress();
  state.registry = new Contract(state.config.registry, registryAbi, state.signer);
  state.token = new Contract(state.config.token, tokenAbi, state.signer);
  state.checkout = new Contract(state.config.checkout, checkoutAbi, state.signer);
  Object.assign(state, NO_VOUCHER, { claim: saved.voucher });
  await refresh();
  notify(`錢包已連接 ${networkName()}。`);
}

async function selectCampaign(slug) {
  state.campaign = state.campaigns.find((campaign) => campaign.slug === slug);
  Object.assign(state, NO_VOUCHER, { tlsnJson: null, tlsnDiagnostic: null });
  if (!state.wallet) return;
  state.claim = saved.voucher;
  await refresh();
}

async function proveMembership(campaign, claimId) {
  state.tlsnPending = true;
  state.tlsnJson = null;
  state.tlsnDiagnostic = null;
  notify(`請在授權視窗同意，然後於新開的 ${campaign.site} 視窗進入 ${campaign.competitor} 會員頁。`);
  try {
    // The verifier's MPC mode does not work with this site yet; see TLSNOTARY.md.
    const result = await window.tlsn.execCode(buildPlugin(pluginTemplate, campaign), {
      requestId: crypto.randomUUID(),
      sessionData: { mode: 'Proxy', claimId },
    });
    if (result?.success === false) {
      state.tlsnDiagnostic = `${result.category || 'UNKNOWN'} · ${result.stage || 'UNKNOWN'}`;
      throw new Error(`會員驗證未完成（${state.tlsnDiagnostic}）。`);
    }
    state.tlsnJson = JSON.stringify(result, null, 2) ?? null;
    if (state.claimStatus !== 'issued') notify('已送出會員證明，正在等待本機 verifier 確認。');
  } finally {
    state.tlsnPending = false;
  }
}

async function proveAndIssue() {
  if (typeof window.tlsn?.execCode !== 'function') {
    throw new Error('請用已安裝 TLSNotary 擴充功能的 Chrome／Edge 開啟此網站。');
  }
  const { wallet, campaign } = state;
  const { claimId, message, expiresAt, ticket } = await issuerApi('/claims', { wallet, campaign: campaign.slug });
  notify('請在錢包簽署這次申請的短效挑戰。');
  const signature = await state.signer.signMessage(message);
  await issuerApi(`/claims/${claimId}/authorize`, { wallet, campaign: campaign.slug, expiresAt, ticket, signature });
  saved.claimId = claimId;
  state.claimStatus = 'awaiting-proof';
  try {
    const claim = await waitForIssuedClaim({
      readClaim: () => issuerApi(`/claims/${claimId}`),
      startProof: () => proveMembership(campaign, claimId),
      onStatus: status => {
        if (state.claimStatus === status) return;
        state.claimStatus = status;
        render();
      },
    });
    acceptClaim(claim);
    await refresh();
    notify(`${campaign.competitor} 會員優惠券已核發給你的錢包。`);
  } finally {
    state.tlsnPending = false;
  }
}

function downloadTlsnResult() {
  if (!state.tlsnJson) return;
  const url = URL.createObjectURL(new Blob([state.tlsnJson], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'rivalswitch-tlsnotary-result.json';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function buy() {
  const tx = await buyWithVoucher({
    signer: state.signer, token: state.token, checkout: state.checkout,
    claim: state.claim, campaign: state.campaign, chainId: state.config.chainId, notify,
  });
  notify('結帳交易正在確認…');
  await tx.wait();
  await refresh({ confirmationTxHash: tx.hash });
  notify('已完成轉換優惠結帳。');
}

function button(id, label, kind = 'primary', disabled = false) {
  return `<button id="${id}" class="button ${kind}" ${disabled || state.busy ? 'disabled' : ''}>${label}</button>`;
}

const VOUCHER_COPY = {
  available: ['優惠券已領取，可以使用了', '可使用・尚未兌換', () => `${escaped(state.campaign.competitor)} 會員驗證成功。優惠券已核發給你的錢包，現在就能以專屬價格結帳。`],
  used: ['優惠券已兌換，結帳完成', '已使用', () => '本次優惠已使用，無法再次兌換。'],
  expired: ['這張優惠券已到期', '已到期', () => '請重新驗證會員資格，領取新的優惠券。'],
  checking: ['正在確認優惠券狀態', '查驗中', () => '正在讀取鏈上狀態，請稍候。'],
  unconfirmed: ['優惠券已核發，等待鏈上同步', '等待同步', () => '錢包節點尚未同步，請稍後重新查驗，無須再次驗證會員資格。'],
};

function voucherCard() {
  const { voucherStatus, claim, config } = state;
  const [title, badge, body] = VOUCHER_COPY[voucherStatus];
  const available = voucherStatus === 'available';
  const expiry = new Date(claim.voucher.expiresAt * 1000).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  return `<section class="voucher-card ${available ? 'is-available' : ''}" aria-labelledby="voucher-heading" role="status">
    <div class="voucher-header"><span class="voucher-kicker">你的 imFoodie 轉換優惠</span><span class="voucher-badge">${badge}</span></div>
    <div class="voucher-body"><span class="voucher-check" aria-hidden="true">${available || voucherStatus === 'used' ? '✓' : '—'}</span><div><h3 id="voucher-heading">${title}</h3><p>${body()}</p></div></div>
    <div class="voucher-offer"><div><span class="voucher-label">imFoodie 三個月會員</span><div class="voucher-price">${escaped(state.campaign.offerPrice)} <span>${escaped(currency())}</span><s>${escaped(config.regularPrice)} ${escaped(currency())}</s></div></div><div class="voucher-action">${available ? button('go-checkout', '使用優惠券結帳 →') : voucherStatus === 'expired' ? button('prove-and-issue', '重新驗證並領取優惠') : button('voucher-refresh', '重新查驗優惠券', 'ghost')}</div></div>
    <div class="voucher-details"><span>憑證 ${escaped(short(claim.uid))}</span><span>有效至 ${escaped(expiry)}（台北時間）</span></div>
  </section>`;
}

function proofPanel() {
  if (state.claim && VOUCHER_COPY[state.voucherStatus]) return voucherCard();
  const { competitor, site, eligibility } = state.campaign;
  const guidance = !state.wallet ? `請先連接 ${networkName()} 錢包，再開始驗證。`
    : state.claimStatus === 'issuing' ? '會員證明已通過，正在簽發優惠券；完成後會自動顯示。'
      : state.claimStatus === 'awaiting-proof' ? '正在等待會員證明；網站會自動追蹤核發結果，請保留此頁。'
        : state.voucherReset ? `優惠券已由管理員重設。請重新驗證 ${escaped(competitor)}，領取這次展示的新優惠券。`
          : '驗證完成後，優惠券會核發給你的錢包，可於結帳時使用一次。';
  return `<section class="tlsn-panel" aria-labelledby="tlsn-heading">
    <div class="tlsn-copy">
      <div class="proof-heading"><div class="eyebrow">02 / Membership verification</div><span class="tag">TLSNotary</span></div>
      <h3 id="tlsn-heading">驗證 ${escaped(competitor)} 會員資格</h3>
      <p>${state.tlsnPending ? `請在新開啟的 ${escaped(site)} 視窗進入 ${escaped(competitor)} 會員頁，待會員資料就緒後，按下「產生會員證明」。` : `透過 TLSNotary 只分享必要的會員狀態，領取 imFoodie 專屬轉換優惠，無須提供帳單或登入資訊。${escaped(eligibility)}。`}</p>
      <p class="tlsn-result">${guidance}</p>
      ${state.tlsnDiagnostic ? `<p class="tlsn-result">上次結果：${escaped(state.tlsnDiagnostic)}</p>` : ''}
    </div>
    <div class="tlsn-actions">
      ${button('prove-and-issue', `證明 ${escaped(competitor)} 並領取優惠`, 'primary', !state.wallet || state.tlsnPending)}
      ${state.tlsnJson ? button('download-tlsn', '下載驗證紀錄', 'ghost') : ''}
    </div>
  </section>`;
}

function campaignPicker() {
  if (state.campaigns.length < 2) return '';
  return `<label class="campaign-picker">目前的會員 <select id="campaign" ${state.busy ? 'disabled' : ''}>${state.campaigns.map(({ slug, competitor }) => `<option value="${escaped(slug)}" ${slug === state.campaign.slug ? 'selected' : ''}>${escaped(competitor)}</option>`).join('')}</select></label>`;
}

function render() {
  const deployed = Boolean(state.config);
  const connected = Boolean(state.wallet);
  const { competitor, offerPrice, eligibility } = state.campaign;
  const regularPrice = state.config?.regularPrice || '0.15';
  const unit = escaped(currency());
  const network = networkName();
  const purchased = state.voucherStatus === 'used';
  const balance = state.balance === null ? '—' : `${Number(state.balance).toLocaleString()} ${currency()}`;
  app.innerHTML = `
    <div class="shell" id="overview">
      <header class="topbar">
        <a class="brand" href="#overview" aria-label="RivalSwitch 首頁"><span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 36 36"><rect x="5" y="11" width="26" height="20" rx="5"/><path d="M12 19h12m-5-5 5 5-5 5M10 6h16"/></svg></span>RivalSwitch<span class="brand-dot">.</span></a>
        <nav class="navigation" aria-label="主要導覽"><a href="#membership"><span aria-hidden="true">◎</span> 會員驗證</a><a href="#how-it-works"><span aria-hidden="true">◇</span> 使用流程</a></nav>
        <div class="top-actions"><span class="network"><span class="network-dot"></span> ${network}</span><button id="connect" class="wallet" ${!deployed || state.busy ? 'disabled' : ''}>${connected ? escaped(short(state.wallet)) : '連接錢包'}</button></div>
      </header>
      <main>
        <section class="hero" aria-labelledby="hero-title">
          <span class="hero-symbol symbol-one" aria-hidden="true">◇</span><span class="hero-symbol symbol-two" aria-hidden="true">↗</span><span class="hero-symbol symbol-three" aria-hidden="true">✧</span>
          <div class="hero-pill">VERIFIED MEMBERSHIP. A BETTER SWITCH.</div>
          <h1 id="hero-title" lang="en">Your membership.<br />A <span class="accent">better switch.</span></h1>
          <p class="hero-subtitle">你的會員資格，值得更好的選擇。</p>
          <p class="intro">用 ${escaped(competitor)} 會員資格，開啟 imFoodie 專屬轉換優惠。<br class="desktop-break" />只分享必要的會員狀態，讓優惠跟著你走。</p>
        </section>
        <div class="switch-workspace" id="membership">
          <section class="offer-card" aria-labelledby="offer-heading">
            <div class="offer-top"><div class="eyebrow">01 / Your next membership</div><span class="offer-badge">轉換專屬</span></div>
            <div class="offer-identity"><div><div class="offer-logo" id="offer-heading">im<em>Foodie</em><span class="brand-dot">.</span></div><p>讓下一份會員，多一個好選擇。</p></div><span class="offer-icon" aria-hidden="true"><svg viewBox="0 0 48 48"><path d="M13 10v28m-6-28v9a6 6 0 0 0 12 0v-9M34 38V10c-7 3-8 15 0 15"/></svg></span></div>
            <div class="offer-title">三個月會員方案</div>
            <div class="price-row"><span class="price">${escaped(offerPrice)}</span><span class="price-unit">${unit}</span><span class="old-price">${escaped(regularPrice)} ${unit}</span></div>
            <div class="offer-route"><span class="source-mark" aria-hidden="true">${escaped(competitor[0])}</span><span>${escaped(competitor)}</span><span class="route-arrow" aria-hidden="true">→</span><span>imFoodie</span></div>
            <ul class="offer-benefits"><li>${escaped(eligibility)}</li><li>優惠資格綁定錢包，一次兌換</li><li>付款與兌領於同一筆交易完成</li></ul>
            <div class="offer-foot"><span aria-hidden="true">◇</span><span>以測試網代幣體驗完整轉換流程。<br />這是示範方案，測試幣沒有貨幣價值。</span></div>
          </section>
          <div class="proof-slot">${campaignPicker()}${proofPanel()}</div>
        </div>
        <div class="feature-line" aria-label="RivalSwitch 核心特色"><span><i aria-hidden="true">◎</i> 只揭露必要會員資訊</span><span><i aria-hidden="true">◇</i> 不需提供完整帳單</span><span><i aria-hidden="true">↗</i> 一次性鏈上優惠</span></div>
        <div class="notice">${!deployed ? '合約尚未部署，或 deployment.json 是舊版；請依 README 重新部署。' : `本示範接受 ${escaped(competitor)} 會員。優惠券以簽章核發，付款與兌換在 ${network} 進行。`}</div>
        <div class="section-top" id="how-it-works"><div><div class="eyebrow">One step closer</div><h2>三步完成轉換</h2></div><div class="section-note">驗證會員、領取優惠，再為下一個選擇結帳。</div></div>
        <section class="steps">
          <article class="step ${state.claim ? 'ready' : ''}"><div class="step-index"><span class="step-number">01</span><span>${state.claim ? '已核發' : '待核發'}</span></div><h3>領取優惠資格</h3><p>issuer 核對 TLSNotary 證明後，為你的錢包簽發一次性優惠券。這一步不需要 gas。</p>${state.claim ? `<div class="step-data">憑證 ${escaped(short(state.claim.uid))}</div>` : ''}</article>
          <article class="step ${state.eligible ? 'ready' : ''}"><div class="step-index"><span class="step-number">02</span><span>${state.eligible ? '可使用' : state.voucherStatus === 'used' ? '已兌換' : state.voucherStatus === 'expired' ? '已到期' : state.claimStatus === 'issuing' ? '簽發中' : '待查驗'}</span></div><h3>鏈上查驗優惠</h3><p>結帳合約查驗活動、錢包、期限與是否已兌領。同一優惠資格只能使用一次。</p><div class="step-data">${state.eligible ? `資格有效 · 優惠價 ${escaped(offerPrice)} ${unit}` : state.voucherStatus === 'used' ? '優惠券已兌換' : state.voucherStatus === 'expired' ? '優惠券已到期' : '資格尚未就緒'}</div>${button('refresh', '重新查驗鏈上狀態', 'ghost', !connected)}</article>
          <article id="checkout-step" class="step ${purchased ? 'ready' : ''}"><div class="step-index"><span class="step-number">03</span><span>${purchased ? '已完成' : '待付款'}</span></div><h3>以優惠價結帳</h3><p>簽名授權後，付款與兌換在同一筆交易中完成。交易失敗時，資格仍可使用。</p><div class="step-data">錢包餘額：${escaped(balance)}</div>${button('buy', purchased ? '已完成結帳' : `支付 ${escaped(offerPrice)} ${unit}`, 'primary', !connected || !state.eligible)}</article>
        </section>
        <section class="bottom-grid"><div class="panel"><h3>從私人資料到可用優惠</h3><p>RivalSwitch 將跨平台資格轉成商家能在鏈上查驗的簽章優惠券。合約會驗證簽章、防止重複兌換，並完成付款。</p><div class="flow"><span>網站資料</span><b>→</b><span>鏈下驗證者</span><b>→</b><span>優惠憑證</span><b>→</b><span>imFoodie 結帳</span></div></div><div class="panel"><h3>付款資產</h3><div class="metric"><span>${unit}</span><strong>${escaped(balance)}</strong></div><div class="metric"><span>優惠憑證</span><strong>${state.claim ? escaped(short(state.claim.uid)) : '尚無'}</strong></div><div class="metric"><span>合約狀態</span><strong>${deployed ? '已部署' : '尚未部署'}</strong></div><a class="faucet-link" href="https://faucet.circle.com/" target="_blank" rel="noopener noreferrer">前往 Circle 水龍頭領取 sepUSDC ↗</a></div></section>
        <footer><a class="footer-brand" href="#overview">↗ RivalSwitch<span>VERIFIED MEMBERSHIP. A BETTER SWITCH.</span></a><p>測試版 · ${network}<br />鏈上錢包與優惠兌領紀錄為公開資訊。</p><a class="back-top" href="#overview">回到頂端 ↑</a></footer>
      </main>
      ${state.toast ? `<div class="toast ${state.error ? 'error' : ''}" role="status">${escaped(state.toast)}</div>` : ''}
    </div>`;
  app.querySelector('#connect')?.addEventListener('click', () => run(connect));
  app.querySelector('#prove-and-issue')?.addEventListener('click', () => run(proveAndIssue));
  app.querySelector('#campaign')?.addEventListener('change', (event) => run(() => selectCampaign(event.target.value)));
  app.querySelector('#download-tlsn')?.addEventListener('click', downloadTlsnResult);
  app.querySelector('#refresh')?.addEventListener('click', () => run(() => refresh()));
  app.querySelector('#voucher-refresh')?.addEventListener('click', () => run(() => refresh()));
  app.querySelector('#go-checkout')?.addEventListener('click', () => {
    app.querySelector('#checkout-step')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    app.querySelector('#buy')?.focus({ preventScroll: true });
  });
  app.querySelector('#buy')?.addEventListener('click', () => run(buy));
}

async function loadDeployment() {
  const response = await fetch('./deployment.json', { cache: 'no-store' });
  const config = response.ok ? await response.json() : null;
  // Deployments made before vouchers were signed off-chain list no campaigns.
  const available = campaigns.filter(({ slug }) => config?.campaigns?.includes(slug));
  if (!NETWORKS[config?.chainId] || !available.length) return;
  Object.assign(state, { config, campaigns: available, campaign: available[0] });
}

state.campaign = campaigns[0];
render();
loadDeployment().catch(() => {}).finally(render);
window.ethereum?.on?.('accountsChanged', () => window.location.reload());
window.ethereum?.on?.('chainChanged', () => window.location.reload());

// Recover after returning from the extension, a background-tab pause, or a
// temporary RPC failure. Never start another proof or transaction here.
async function resumeVoucherSync() {
  if (!state.wallet || state.busy) return;
  const pending = ['awaiting-proof', 'issuing'].includes(state.claimStatus);
  if (!pending && state.voucherStatus !== 'unconfirmed') return;
  await run(() => refresh());
}
window.setInterval(resumeVoucherSync, 4000);
window.addEventListener('focus', resumeVoucherSync);
