// Issuance comes from the authenticated verifier webhook. Extension completion
// is independent and must not block displaying an already issued voucher.
export async function waitForIssuedClaim({ readClaim, startProof, onStatus = () => {},
  timeoutMs = 10 * 60 * 1000, now = Date.now,
  delay = () => new Promise(resolve => setTimeout(resolve, 2000)),
}) {
  const deadline = now() + timeoutMs;
  let proofFailure = null;
  let failedAt = null;
  Promise.resolve().then(startProof).then(matched => {
    if (matched === false) throw new Error('Uber 回應未標示 MEMBER／UBER_ONE；未核發優惠。');
  }).catch(error => { proofFailure = error; failedAt = now(); });
  while (now() < deadline) {
    let claim;
    try { claim = await readClaim(); }
    catch { /* Retry transient API failures without losing the authorized claim. */ }
    if (claim?.status === 'issued' && claim.uid) return claim;
    if (claim?.status === 'error') throw new Error('證明已通過，但鏈上核發失敗；請查看本機 issuer 記錄。');
    if (claim) onStatus(claim.status);
    // Give an in-flight webhook time to arrive after an extension error.
    if (proofFailure && claim?.status === 'awaiting-proof' && now() - failedAt >= 10000) throw proofFailure;
    await delay();
  }
  throw new Error('核發尚未完成，網站會繼續同步；也可按「重新查驗鏈上狀態」，無須再次驗證。');
}

export async function recoverIssuedClaim({ readClaim, currentUid = null }) {
  const claim = await readClaim();
  return { ...claim, changed: claim.status === 'issued' && Boolean(claim.uid) && claim.uid !== currentUid };
}
