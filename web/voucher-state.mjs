import { VOUCHER_STATUS } from '../shared/voucher.mjs';

export async function readVoucherState({ registry, claim, blockTag }) {
  const status = VOUCHER_STATUS[Number(await registry.voucherStatus(claim.voucher, claim.signature, { blockTag }))];
  if (!status) throw new Error('Unknown voucher status.');
  return { status, eligible: status === 'available', expiresAt: claim.voucher.expiresAt };
}

export async function retryRead(read, { attempts = 1, delay = () => new Promise(resolve => setTimeout(resolve, 1500)) } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await read(); }
    catch (error) {
      if (attempt >= attempts) throw error;
      await delay();
    }
  }
}
