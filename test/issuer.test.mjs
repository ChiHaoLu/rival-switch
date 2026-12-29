import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Wallet, verifyTypedData } from 'ethers';
import { campaigns } from '../campaigns/index.mjs';
import { voucherNullifier } from '../server/nullifier.mjs';
import { createIssuer } from '../server/issuer.mjs';
import { ClaimStore } from '../server/store.mjs';
import { campaignIdOf, signVoucher } from '../shared/voucher.mjs';

const [campaign] = campaigns;
const issuerWallet = new Wallet(`0x${'11'.repeat(32)}`);
const deployment = { chainId: 31337, registry: '0x00000000000000000000000000000000000000AA' };
const webhookToken = 'w'.repeat(32);
const nullifierSecret = 'n'.repeat(32);
const ORIGIN = 'http://127.0.0.1:4173';
const transcript = JSON.parse(readFileSync(new URL('fixtures/uber-one-transcript.json', import.meta.url)));
const accountTranscript = JSON.parse(readFileSync(new URL('fixtures/uber-one-account-transcript.json', import.meta.url)));

async function start(t, options = {}) {
  const file = options.file ?? join(mkdtempSync(join(tmpdir(), 'rivalswitch-')), 'claims.json');
  const server = createIssuer({
    chainId: 31337, campaigns, webhookToken, nullifierSecret, allowedOrigins: [ORIGIN],
    store: new ClaimStore(file), retryDelay: 1, log: { log() {}, error() {} },
    readNullifier: async () => ({ used: false, generation: 0 }),
    sign: (voucher) => signVoucher(issuerWallet, deployment, voucher),
    ...options,
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const stop = () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); });
  t.after(stop);
  const call = async (path, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: body === undefined ? 'GET' : 'POST', body: body && JSON.stringify(body), headers,
    });
    return { status: response.status, headers: response.headers, ...await response.json().catch(() => ({})) , code: response.status };
  };
  const authorize = async (wallet = Wallet.createRandom()) => {
    const claim = await call('/claims', { wallet: wallet.address, campaign: campaign.slug });
    const body = {
      wallet: wallet.address, campaign: campaign.slug, expiresAt: claim.expiresAt,
      ticket: claim.ticket, signature: await wallet.signMessage(claim.message),
    };
    const result = await call(`/claims/${claim.claimId}/authorize`, body);
    return { claimId: claim.claimId, wallet, body, result };
  };
  const prove = (claimId, value = transcript, token = webhookToken) => call('/webhook/tlsn', {
    server_name: campaign.request.host, session: { id: 'session', claimId }, transcript: value,
  }, { authorization: `Bearer ${token}` });
  const settled = async (claimId) => {
    for (let i = 0; i < 200; i++) {
      const claim = await call(`/claims/${claimId}`);
      if (claim.status !== 'issuing') return claim;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('Claim did not settle');
  };
  return { file, stop, call, authorize, prove, settled };
}

test('issues a voucher signed for the claiming wallet', async (t) => {
  const { authorize, prove, settled, file } = await start(t);
  const { claimId, wallet, result } = await authorize();
  assert.equal(result.code, 200);
  assert.equal((await prove(claimId)).code, 202);
  const claim = await settled(claimId);
  assert.equal(claim.status, 'issued');
  assert.equal(claim.voucher.recipient, wallet.address);
  assert.equal(claim.voucher.nullifier, voucherNullifier(nullifierSecret, campaignIdOf(campaign), { wallet: wallet.address }));
  assert.equal((await prove(claimId)).code, 409);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const types = { Voucher: [['campaignId', 'bytes32'], ['recipient', 'address'], ['nullifier', 'bytes32'], ['generation', 'uint256'], ['expiresAt', 'uint64']].map(([name, type]) => ({ name, type })) };
  const domain = { name: 'RivalSwitch', version: '1', chainId: 31337, verifyingContract: deployment.registry };
  assert.equal(verifyTypedData(domain, types, claim.voucher, claim.signature), issuerWallet.address);
});

test('unsigned requests are never stored', async (t) => {
  const { call, file } = await start(t, { maxPostsPerMinute: 1000 });
  for (let i = 0; i < 50; i++) {
    assert.equal((await call('/claims', { wallet: issuerWallet.address, campaign: campaign.slug })).code, 201);
  }
  assert.throws(() => statSync(file), { code: 'ENOENT' });
});

test('rejects bad signatures, altered challenges and repeated authorization', async (t) => {
  const { call, authorize } = await start(t);
  const { claimId, body } = await authorize();
  assert.equal((await call(`/claims/${claimId}/authorize`, body)).code, 409);
  const claim = await call('/claims', { wallet: body.wallet, campaign: campaign.slug });
  const path = `/claims/${claim.claimId}/authorize`;
  assert.equal((await call(path, { ...body, ticket: claim.ticket, expiresAt: claim.expiresAt })).code, 401);
  assert.equal((await call(path, { ...body, expiresAt: claim.expiresAt + 1e9 })).code, 401);
  assert.equal((await call(path, {})).code, 401);

  // A valid signature over a self-made challenge still lacks the server's ticket.
  const wallet = Wallet.createRandom();
  const real = await call('/claims', { wallet: wallet.address, campaign: campaign.slug });
  const later = real.expiresAt + 60_000;
  const message = real.message.replace(new Date(real.expiresAt).toISOString(), new Date(later).toISOString());
  assert.equal((await call(`/claims/${real.claimId}/authorize`, {
    wallet: wallet.address, campaign: campaign.slug, expiresAt: later, ticket: real.ticket, signature: await wallet.signMessage(message),
  })).code, 401);
});

test('rejects webhooks without the token, a pending claim or a matching proof', async (t) => {
  const { call, authorize, prove } = await start(t);
  const { claimId } = await authorize();
  assert.equal((await prove(claimId, transcript, 'x'.repeat(32))).code, 401);
  assert.equal((await prove('unknown')).code, 409);
  assert.equal((await prove(claimId, { ...transcript, recv: 'HTTP/1.1 200 OK' })).code, 422);
  assert.equal((await call(`/claims/${claimId}`)).status, 'awaiting-proof');
});

test('retries chain failures without another proof', async (t) => {
  let reads = 0;
  const { authorize, prove, settled } = await start(t, {
    readNullifier: async () => {
      if (++reads < 4) throw new Error('RPC unavailable');
      return { used: false, generation: 2 };
    },
  });
  const { claimId } = await authorize();
  await prove(claimId);
  const claim = await settled(claimId);
  assert.equal(claim.status, 'issued');
  assert.equal(claim.voucher.generation, 2);
  assert.equal(reads, 4);
});

test('gives up after the retry window', async (t) => {
  let time = Date.now();
  const { authorize, prove, settled } = await start(t, {
    now: () => time,
    readNullifier: async () => { time += 31 * 60_000; throw new Error('RPC unavailable'); },
  });
  const { claimId } = await authorize();
  await prove(claimId);
  const claim = await settled(claimId);
  assert.deepEqual([claim.status, claim.reason], ['error', 'chain-unavailable']);
});

test('a proven claim is issued after a restart', async (t) => {
  const first = await start(t, { readNullifier: () => new Promise(() => {}) });
  const { claimId } = await first.authorize();
  assert.equal((await first.prove(claimId)).code, 202);
  await first.stop();
  const second = await start(t, { file: first.file });
  assert.equal((await second.settled(claimId)).status, 'issued');
});

test('a claim that was already redeemed is refused', async (t) => {
  const { authorize, prove, settled } = await start(t, { readNullifier: async () => ({ used: true, generation: 0 }) });
  const { claimId } = await authorize();
  await prove(claimId);
  const claim = await settled(claimId);
  assert.deepEqual([claim.status, claim.reason, claim.signature], ['error', 'already-redeemed', undefined]);
});

test('one account gets the same nullifier from different wallets, and its ID is not stored', async (t) => {
  const accountIdPath = 'data.body.membershipHubViewData.membershipHubViewResponse.membershipAnalyticsMeta.userUuid';
  const { authorize, prove, settled, file } = await start(t, { campaigns: [{ ...campaign, accountIdPath }] });
  const nullifiers = [];
  for (let i = 0; i < 2; i++) {
    const { claimId } = await authorize();
    assert.equal((await prove(claimId, accountTranscript)).code, 202);
    nullifiers.push((await settled(claimId)).voucher.nullifier);
  }
  assert.equal(nullifiers[0], nullifiers[1]);
  assert.ok(!readFileSync(file, 'utf8').includes('11111111-2222'));
});

test('limits requests per address and claims per wallet', async (t) => {
  const { call, authorize } = await start(t, { maxPostsPerMinute: 5, maxClaims: 1 });
  const first = await authorize();
  const second = await authorize(first.wallet);
  assert.equal(second.result.code, 200);
  assert.equal((await call(`/claims/${first.claimId}`)).code, 404);
  assert.equal((await call('/claims', { wallet: first.wallet.address, campaign: campaign.slug })).code, 201);
  assert.equal((await call('/claims', { wallet: first.wallet.address, campaign: campaign.slug })).code, 429);
});

test('refuses new wallets at capacity', async (t) => {
  const { authorize } = await start(t, { maxClaims: 1 });
  await authorize();
  assert.equal((await authorize()).result.code, 503);
});

test('answers only allowed origins', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('/health', undefined, { origin: 'https://evil.example' })).code, 403);
  const allowed = await call('/health', undefined, { origin: ORIGIN });
  assert.equal(allowed.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal((await call('/missing')).code, 404);
});

test('a damaged claim file stops startup instead of being overwritten', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'rivalswitch-')), 'claims.json');
  writeFileSync(file, '[{"id":');
  assert.throws(() => new ClaimStore(file), /damaged/);
  assert.equal(readFileSync(file, 'utf8'), '[{"id":');
});
