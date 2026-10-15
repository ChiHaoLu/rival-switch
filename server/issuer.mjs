import { randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { Contract, NonceManager, Wallet, getAddress, verifyMessage } from 'ethers';
import { assertSepolia, sepoliaProvider } from '../scripts/sepolia-rpc.mjs';
import { isUberOneWebhook } from './proof.mjs';
import { voucherNullifier } from './nullifier.mjs';

const root = resolve(import.meta.dirname, '..');
const deployment = JSON.parse(await readFile(resolve(root, 'web/deployment.json'), 'utf8'));
if (deployment.demo !== false || deployment.chainId !== 11155111) {
  throw new Error('Deploy the issuer-only Sepolia registry before starting the issuer.');
}
await assertSepolia();

const privateKey = process.env.SEPOLIA_DEPLOYER_PRIVATE_KEY;
const webhookToken = process.env.RIVALSWITCH_WEBHOOK_TOKEN;
const nullifierSecret = process.env.RIVALSWITCH_NULLIFIER_SECRET;
if (!privateKey || !webhookToken || !nullifierSecret || webhookToken.length < 32 || nullifierSecret.length < 32) {
  throw new Error('Set the issuer key, webhook token, and nullifier secret in .env.local.');
}

const signer = new NonceManager(new Wallet(privateKey, sepoliaProvider));
const registry = new Contract(deployment.registry, [
  'function issuer() view returns (address)',
  'function issue(bytes32 campaignId,address recipient,bytes32 nullifier,uint64 expiresAt) returns (bytes32)',
  'function isEligible(bytes32 uid,address recipient,bytes32 campaignId) view returns (bool)',
  'event VoucherIssued(bytes32 indexed uid,bytes32 indexed campaignId,address indexed recipient,bytes32 nullifier,uint64 expiresAt)',
], signer);
if ((await registry.issuer()).toLowerCase() !== (await signer.getAddress()).toLowerCase()) {
  throw new Error('Issuer key does not match the deployed registry.');
}

const claims = new Map();
const usedSessions = new Set();
const claimLifetimeMs = 10 * 60 * 1000;
const allowedOrigins = new Set(['http://127.0.0.1:4173', 'http://localhost:4173']);
const port = Number(process.env.RIVALSWITCH_ISSUER_PORT || 4174);
// Docker Desktop reaches the host through host.docker.internal, which cannot
// connect to a listener bound only to the host loopback interface.
const host = process.env.RIVALSWITCH_ISSUER_HOST || '0.0.0.0';
let issueQueue = Promise.resolve();

function json(res, status, data, origin) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...(allowedOrigins.has(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
  });
  res.end(JSON.stringify(data));
}

async function readJson(req, maxBytes = 1024 * 1024) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > maxBytes) throw new Error('Request too large');
  }
  return JSON.parse(data || '{}');
}

function authorizedWebhook(value) {
  const expected = Buffer.from(`Bearer ${webhookToken}`);
  const received = Buffer.from(value || '');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

function publicClaim(claim) {
  return { status: claim.status, uid: claim.uid || null, txHash: claim.txHash || null };
}

function queueIssue(claim) {
  issueQueue = issueQueue.catch(() => {}).then(async () => {
    try {
      const nullifier = voucherNullifier(nullifierSecret, deployment.campaignId, claim.wallet);
      const expiresAt = Math.floor(Date.now() / 1000) + 60 * 60;
      const tx = await registry.issue(deployment.campaignId, claim.wallet, nullifier, expiresAt);
      claim.txHash = tx.hash;
      const receipt = await tx.wait();
      const event = receipt.logs.map((log) => {
        try { return registry.interface.parseLog(log); } catch { return null; }
      }).find((log) => log?.name === 'VoucherIssued');
      if (!event) throw new Error('VoucherIssued event missing');
      claim.uid = event.args.uid;
      claim.status = 'issued';
      console.log(`Issued Uber One voucher for ${claim.wallet}: ${tx.hash}`);
    } catch (error) {
      claim.status = 'error';
      console.error('Voucher issuance failed:', error?.shortMessage || error?.message || 'unknown');
    }
  });
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  const url = new URL(req.url || '/', 'http://localhost');
  if (origin && !allowedOrigins.has(origin)) return json(res, 403, { error: 'Origin not allowed' }, origin);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      vary: 'Origin',
    });
    return res.end();
  }

  try {
    if (req.method === 'GET' && url.pathname === '/health') {
      return json(res, 200, { ok: true, chainId: 11155111, mode: 'verified-issuer' }, origin);
    }
    if (req.method === 'POST' && url.pathname === '/claims') {
      const { wallet } = await readJson(req, 4096);
      let address;
      try { address = getAddress(wallet); } catch { return json(res, 400, { error: 'Invalid wallet' }, origin); }
      if (claims.size >= 100) return json(res, 429, { error: 'Too many active claims' }, origin);
      const id = randomUUID();
      const expiresAt = Date.now() + claimLifetimeMs;
      const message = `RivalSwitch Uber One claim\nOrigin: http://127.0.0.1:4173\nChain: 11155111\nCampaign: ${deployment.campaignId}\nWallet: ${address}\nClaim: ${id}\nExpires: ${new Date(expiresAt).toISOString()}`;
      claims.set(id, { id, wallet: address, message, expiresAt, status: 'challenge' });
      return json(res, 201, { claimId: id, message, expiresAt }, origin);
    }
    const claimMatch = url.pathname.match(/^\/claims\/([0-9a-f-]{36})(?:\/(authorize))?$/);
    if (claimMatch) {
      const claim = claims.get(claimMatch[1]);
      if (!claim || claim.expiresAt < Date.now()) return json(res, 404, { error: 'Claim expired' }, origin);
      if (req.method === 'GET' && !claimMatch[2]) return json(res, 200, publicClaim(claim), origin);
      if (req.method === 'POST' && claimMatch[2]) {
        if (claim.status !== 'challenge') return json(res, 409, { error: 'Claim already authorized' }, origin);
        const { signature } = await readJson(req, 4096);
        let recovered;
        try { recovered = getAddress(verifyMessage(claim.message, signature)); } catch {}
        if (recovered !== claim.wallet) return json(res, 401, { error: 'Invalid signature' }, origin);
        claim.status = 'awaiting-proof';
        return json(res, 200, { claimId: claim.id, status: claim.status }, origin);
      }
    }
    if (req.method === 'POST' && url.pathname === '/webhook/tlsn') {
      if (!authorizedWebhook(req.headers.authorization)) return json(res, 401, { error: 'Unauthorized' }, origin);
      const payload = await readJson(req);
      const claim = claims.get(payload?.session?.claimId);
      const sessionId = payload?.session?.id;
      if (!claim || claim.status !== 'awaiting-proof' || claim.expiresAt < Date.now()
        || typeof sessionId !== 'string' || usedSessions.has(sessionId)) {
        return json(res, 409, { error: 'No pending claim' }, origin);
      }
      if (!isUberOneWebhook(payload)) return json(res, 422, { error: 'Proof fields did not match' }, origin);
      usedSessions.add(sessionId);
      claim.status = 'issuing';
      queueIssue(claim);
      return json(res, 202, { accepted: true }, origin);
    }
    return json(res, 404, { error: 'Not found' }, origin);
  } catch (error) {
    return json(res, 400, { error: error?.message === 'Request too large' ? 'Request too large' : 'Invalid request' }, origin);
  }
});

setInterval(() => {
  const now = Date.now();
  for (const [id, claim] of claims) {
    if (claim.expiresAt + 60 * 60 * 1000 < now) claims.delete(id);
  }
}, 60 * 1000).unref();

server.listen(port, host, () => console.log(`RivalSwitch issuer listening on ${host}:${port}`));
