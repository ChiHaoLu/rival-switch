import test from 'node:test';
import assert from 'node:assert/strict';
import { readVoucherState, retryVoucherRead, VoucherSyncPending } from '../web/voucher-state.mjs';

function context({ issued = true, eligible = true, reset = false, used = false } = {}) {
  const blocks = [];
  return {
    blocks,
    args: {
      uid: 'voucher', wallet: 'wallet', campaignId: 'campaign', resettable: true,
      blockTag: 123, nowSeconds: 100,
      registry: {
        vouchers: async (_uid, at) => { blocks.push(at.blockTag); return { issued, campaignId: 'campaign', nullifier: 'nullifier', expiresAt: 200n }; },
        isEligible: async (_uid, _wallet, _campaign, at) => { blocks.push(at.blockTag); return eligible; },
        isReset: async (_uid, at) => { blocks.push(at.blockTag); return reset; },
        usedNullifiers: async (_campaign, _nullifier, at) => { blocks.push(at.blockTag); return used; },
      },
    },
  };
}

test('a lagging RPC does not classify an unseen issuance as an invalid voucher', async () => {
  const { args } = context({ issued: false, eligible: false });
  await assert.rejects(readVoucherState(args), VoucherSyncPending);
});

test('a new issuance becomes usable after retrying a lagging RPC', async () => {
  let reads = 0;
  const result = await retryVoucherRead(() => {
    const { args } = context(++reads === 1 ? { issued: false, eligible: false } : {});
    return readVoucherState(args);
  }, { attempts: 3, delay: async () => {} });
  assert.equal(reads, 2);
  assert.equal(result.status, 'available');
  assert.equal(result.eligible, true);
});

test('used status is read at the same block as the voucher and eligibility', async () => {
  const { args, blocks } = context({ eligible: false, used: true });
  assert.equal((await readVoucherState(args)).status, 'used');
  assert.deepEqual(blocks, [123, 123, 123, 123]);
});

test('a reset voucher cannot be presented as available', async () => {
  const { args } = context({ eligible: false, reset: true });
  const result = await readVoucherState(args);
  assert.equal(result.status, 'reset');
  assert.equal(result.eligible, false);
});

test('persistent RPC errors stop after the retry budget rather than reporting invalidity', async () => {
  let reads = 0;
  await assert.rejects(retryVoucherRead(async () => {
    reads++;
    throw new Error('RPC unavailable');
  }, { attempts: 3, delay: async () => {} }), /RPC unavailable/);
  assert.equal(reads, 3);
});
