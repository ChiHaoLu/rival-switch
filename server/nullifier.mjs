import { createHmac } from 'node:crypto';

/**
 * Public, non-reversible marker for one claim per campaign. Uses the account ID
 * when the campaign proves one, otherwise the wallet.
 */
export function voucherNullifier(secret, campaignId, { wallet, accountId }) {
  const subject = accountId ? `account:${accountId}` : `wallet:${wallet.toLowerCase()}`;
  return `0x${createHmac('sha256', secret).update(`${campaignId}:${subject}`).digest('hex')}`;
}
