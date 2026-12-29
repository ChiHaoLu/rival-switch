import assert from 'node:assert/strict';
import test from 'node:test';
import { readVoucherState, retryRead } from '../web/voucher-state.mjs';

const claim = { voucher: { expiresAt: 200 }, signature: '0x' };
const read = (code, calls = []) => readVoucherState({
  claim, blockTag: 123,
  registry: { voucherStatus: async (...args) => { calls.push(args); return code; } },
});

test('maps every contract status and reads it at the requested block', async () => {
  const calls = [];
  const states = await Promise.all([0n, 1n, 2n, 3n, 4n].map((code) => read(code, calls)));
  assert.deepEqual(states.map(({ status }) => status), ['available', 'invalid', 'expired', 'used', 'reset']);
  assert.deepEqual(states.map(({ eligible }) => eligible), [true, false, false, false, false]);
  assert.ok(calls.every(([voucher, signature, at]) => voucher === claim.voucher && signature === '0x' && at.blockTag === 123));
});

test('an unknown status is an error, not an invalid voucher', async () => {
  await assert.rejects(read(9n), /Unknown/);
});

test('reads are retried up to the limit', async () => {
  const delay = async () => {};
  let reads = 0;
  assert.equal(await retryRead(async () => { if (++reads < 3) throw new Error('lagging'); return 'ok'; }, { attempts: 3, delay }), 'ok');
  reads = 0;
  await assert.rejects(retryRead(async () => { reads++; throw new Error('RPC unavailable'); }, { attempts: 3, delay }), /RPC unavailable/);
  assert.equal(reads, 3);
});
