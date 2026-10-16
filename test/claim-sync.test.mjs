import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForIssuedClaim, recoverIssuedClaim } from '../web/claim-sync.mjs';

function clock() {
  let time = 0;
  return { now: () => time, delay: async () => { time += 2000; } };
}
const issued = { status: 'issued', uid: 'new-voucher', txHash: 'issuance-tx' };

test('confirmed issuance is displayed even when extension completion never returns', async () => {
  let reads = 0;
  const statuses = [];
  const result = await waitForIssuedClaim({
    ...clock(), startProof: () => new Promise(() => {}),
    readClaim: async () => ++reads < 3 ? { status: 'issuing' } : issued,
    onStatus: status => statuses.push(status),
  });
  assert.equal(result.uid, issued.uid);
  assert.equal(reads, 3);
  assert.deepEqual(statuses, ['issuing', 'issuing']);
});

test('issuer success survives an extension error after the webhook', async () => {
  let reads = 0;
  const result = await waitForIssuedClaim({
    ...clock(), startProof: async () => { throw new Error('Extension disconnected'); },
    readClaim: async () => ++reads < 8 ? { status: 'issuing' } : issued,
  });
  assert.equal(result.uid, issued.uid);
});

test('successful extension output alone never grants a voucher', async () => {
  await assert.rejects(waitForIssuedClaim({
    ...clock(), timeoutMs: 6000, startProof: async () => true,
    readClaim: async () => ({ status: 'awaiting-proof' }),
  }), /核發尚未完成/);
});

test('temporary issuer connection failures recover without repeating proof', async () => {
  let reads = 0, proofs = 0;
  const result = await waitForIssuedClaim({
    ...clock(), startProof: async () => { proofs++; return true; },
    readClaim: async () => { if (++reads < 3) throw new Error('offline'); return issued; },
  });
  assert.equal(result.uid, issued.uid);
  assert.equal(proofs, 1);
});

test('chain issuance errors surface instead of showing a successful membership as a voucher', async () => {
  await assert.rejects(waitForIssuedClaim({
    ...clock(), startProof: async () => true, readClaim: async () => ({ status: 'error' }),
  }), /鏈上核發失敗/);
});

test('refresh recovers a new voucher when no UID or an old UID is cached', async () => {
  for (const currentUid of [null, 'reset-voucher']) {
    const result = await recoverIssuedClaim({ currentUid, readClaim: async () => issued });
    assert.equal(result.changed, true);
    assert.equal(result.uid, 'new-voucher');
    assert.equal(result.txHash, 'issuance-tx');
  }
  assert.equal((await recoverIssuedClaim({ currentUid: issued.uid, readClaim: async () => issued })).changed, false);
});
