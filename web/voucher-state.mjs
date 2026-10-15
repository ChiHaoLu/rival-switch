export class VoucherSyncPending extends Error {}

// All reads use the same block. A not-yet-visible issuance is a sync condition,
// never evidence that the user's newly issued voucher is invalid.
export async function readVoucherState({ registry, uid, wallet, campaignId, resettable, blockTag, nowSeconds }) {
  const atBlock = { blockTag };
  const [voucher, eligible, reset] = await Promise.all([
    registry.vouchers(uid, atBlock),
    registry.isEligible(uid, wallet, campaignId, atBlock),
    resettable ? registry.isReset(uid, atBlock) : false,
  ]);
  if (!voucher.issued) throw new VoucherSyncPending('Voucher issuance is not visible at this block yet.');
  const expiresAt = Number(voucher.expiresAt);
  if (reset) return { status: 'reset', eligible: false, expiresAt };
  if (eligible) return { status: 'available', eligible: true, expiresAt };
  const used = await registry.usedNullifiers(voucher.campaignId, voucher.nullifier, atBlock);
  return { status: used ? 'used' : expiresAt <= nowSeconds ? 'expired' : 'unavailable', eligible: false, expiresAt };
}

export async function retryVoucherRead(read, { attempts = 1, delay = () => new Promise(resolve => setTimeout(resolve, 1500)) } = {}) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try { return await read(); }
    catch (error) {
      if (attempt === attempts - 1) throw error;
      await delay();
    }
  }
}
