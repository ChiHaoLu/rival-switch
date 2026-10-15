import { createHmac } from 'node:crypto';

export function voucherNullifier(secret, campaignId, wallet) {
  return `0x${createHmac('sha256', secret)
    .update(`${campaignId}:${wallet.toLowerCase()}`).digest('hex')}`;
}
