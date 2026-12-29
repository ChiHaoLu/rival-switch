const REASONS = {
  'already-redeemed': '這個會員資格已兌換過本次優惠，無法再次領取。',
  'chain-unavailable': '證明已通過，但暫時無法讀取鏈上狀態；請稍後重新驗證。',
};

// The issuer signs a voucher after the verifier's webhook, independently of the
// extension. A late or failed extension result must not hide a finished claim.
export async function waitForIssuedClaim({ readClaim, startProof, onStatus = () => {},
  timeoutMs = 10 * 60 * 1000, now = Date.now,
  delay = () => new Promise(resolve => setTimeout(resolve, 2000)),
}) {
  const deadline = now() + timeoutMs;
  let proofFailure = null;
  let failedAt = null;
  Promise.resolve().then(startProof).catch(error => { proofFailure = error; failedAt = now(); });
  while (now() < deadline) {
    let claim;
    try { claim = await readClaim(); }
    catch { /* Retry transient API failures without losing the authorized claim. */ }
    if (claim?.status === 'issued') return claim;
    if (claim?.status === 'error') throw new Error(REASONS[claim.reason] ?? '優惠券核發失敗；請查看本機 issuer 記錄。');
    if (claim) onStatus(claim.status);
    // Give an in-flight webhook time to arrive after an extension error.
    if (proofFailure && claim?.status === 'awaiting-proof' && now() - failedAt >= 10000) throw proofFailure;
    await delay();
  }
  throw new Error('核發尚未完成，網站會繼續同步；也可按「重新查驗鏈上狀態」，無須再次驗證。');
}
