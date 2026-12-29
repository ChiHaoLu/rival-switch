import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { getAddress, verifyMessage } from 'ethers';
import { campaignIdOf } from '../shared/voucher.mjs';
import { voucherNullifier } from './nullifier.mjs';
import { verifyMembership } from './transcript.mjs';

const MINUTE = 60_000;
const CLAIM_LIFETIME = 10 * MINUTE;
const VOUCHER_LIFETIME = 60 * MINUTE;
const ISSUE_RETRY_WINDOW = 30 * MINUTE;
const ERROR_RETENTION = 60 * MINUTE;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sameText(a, b) {
  const [left, right] = [Buffer.from(String(a ?? '')), Buffer.from(String(b ?? ''))];
  return left.length === right.length && timingSafeEqual(left, right);
}

async function readJson(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Request too large');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (value && typeof value === 'object') return value;
  } catch { /* Reported below. */ }
  throw new HttpError(400, 'Invalid JSON');
}

/**
 * Claim states: awaiting-proof -> issuing -> issued | error.
 * Nothing is stored until the wallet signs its challenge, so unsigned requests
 * cannot fill the store. A claim that has a valid proof survives restarts and
 * chain outages without asking the member for another proof.
 *
 * @param {object} options
 * @param {(campaignId: string, nullifier: string) => Promise<{ used: boolean, generation: number }>} options.readNullifier
 * @param {(voucher: object) => Promise<{ voucher: object, signature: string, uid: string }>} options.sign
 */
export function createIssuer({
  chainId, campaigns, readNullifier, sign, store, webhookToken, nullifierSecret,
  allowedOrigins, log = console, now = Date.now, retryDelay = 1000, maxClaims = 1000, maxPostsPerMinute = 30,
}) {
  const posts = new Map();
  const timers = new Set();
  let closed = false;
  const findCampaign = (slug) => campaigns.find((campaign) => campaign.slug === slug);

  function challenge({ claimId, wallet, campaign, expiresAt }) {
    const message = [
      `RivalSwitch ${campaign.competitor} claim`,
      `Chain: ${chainId}`,
      `Campaign: ${campaign.slug}`,
      `Wallet: ${wallet}`,
      `Claim: ${claimId}`,
      `Expires: ${new Date(expiresAt).toISOString()}`,
    ].join('\n');
    return { message, ticket: createHmac('sha256', nullifierSecret).update(`challenge:${message}`).digest('hex') };
  }

  function prune() {
    const time = now();
    store.deleteWhere(({ status, expiresAt }) => status !== 'issuing' && expiresAt <= time);
  }

  function limitPosts(address) {
    if (!posts.has(address) && posts.size >= 10_000) throw new HttpError(429, 'Too many requests');
    const count = (posts.get(address) ?? 0) + 1;
    posts.set(address, count);
    if (count > maxPostsPerMinute) throw new HttpError(429, 'Too many requests');
  }

  async function issue(claimId, attempt = 0) {
    const claim = store.get(claimId);
    if (closed || claim?.status !== 'issuing') return;
    const fail = (reason) => {
      store.set({ ...claim, status: 'error', reason, expiresAt: now() + ERROR_RETENTION });
      log.error(`Claim ${claimId} failed: ${reason}`);
    };
    try {
      const campaignId = campaignIdOf({ slug: claim.campaign });
      const { used, generation } = await readNullifier(campaignId, claim.nullifier);
      if (closed) return;
      if (used) return fail('already-redeemed');
      const expiresAt = now() + VOUCHER_LIFETIME;
      const signed = await sign({
        campaignId, recipient: claim.wallet, nullifier: claim.nullifier, generation,
        expiresAt: Math.floor(expiresAt / 1000),
      });
      store.set({ ...claim, ...signed, status: 'issued', expiresAt });
      log.log(`Issued ${claim.campaign} voucher to ${claim.wallet}.`);
    } catch (error) {
      if (now() >= claim.retryUntil) return fail('chain-unavailable');
      log.error(`Claim ${claimId} will be retried: ${error?.shortMessage || error?.message || 'unknown error'}`);
      const timer = setTimeout(() => {
        timers.delete(timer);
        issue(claimId, attempt + 1);
      }, Math.min(retryDelay * 2 ** attempt, 30_000));
      timers.add(timer);
    }
  }

  const routes = {
    async 'GET /health'() {
      return [200, { ok: true, chainId }];
    },

    async 'POST /claims'(req) {
      const body = await readJson(req, 4096);
      let wallet;
      try { wallet = getAddress(body.wallet); } catch { throw new HttpError(400, 'Invalid wallet'); }
      const campaign = findCampaign(body.campaign);
      if (!campaign) throw new HttpError(400, 'Unknown campaign');
      const claimId = randomUUID();
      const expiresAt = now() + CLAIM_LIFETIME;
      return [201, { claimId, expiresAt, ...challenge({ claimId, wallet, campaign, expiresAt }) }];
    },

    async 'POST /claims/:id/authorize'(req, claimId) {
      const body = await readJson(req, 4096);
      const campaign = findCampaign(body.campaign);
      let expected, signer;
      try {
        const wallet = getAddress(body.wallet);
        expected = { wallet, ...challenge({ claimId, wallet, campaign, expiresAt: body.expiresAt }) };
        signer = getAddress(verifyMessage(expected.message, body.signature));
      } catch { throw new HttpError(401, 'Invalid signature'); }
      if (!sameText(expected.ticket, body.ticket) || signer !== expected.wallet) throw new HttpError(401, 'Invalid signature');
      if (body.expiresAt <= now()) throw new HttpError(410, 'Claim expired');
      if (store.get(claimId)) throw new HttpError(409, 'Claim already authorized');
      prune();
      // A new attempt replaces the wallet's unfinished one.
      store.deleteWhere((claim) => claim.status === 'awaiting-proof'
        && claim.wallet === expected.wallet && claim.campaign === campaign.slug);
      if (store.size >= maxClaims) throw new HttpError(503, 'Too many active claims');
      store.set({ id: claimId, wallet: expected.wallet, campaign: campaign.slug, status: 'awaiting-proof', expiresAt: body.expiresAt });
      return [200, { claimId, status: 'awaiting-proof' }];
    },

    async 'GET /claims/:id'(req, claimId) {
      const claim = store.get(claimId);
      if (!claim || (claim.status !== 'issuing' && claim.expiresAt <= now())) throw new HttpError(404, 'Claim expired');
      const { status, reason, uid, voucher, signature } = claim;
      return [200, { status, reason, uid, voucher, signature }];
    },

    async 'POST /webhook/tlsn'(req) {
      if (!sameText(req.headers.authorization, `Bearer ${webhookToken}`)) throw new HttpError(401, 'Unauthorized');
      const payload = await readJson(req, 4 * 1024 * 1024);
      const claim = store.get(payload.session?.claimId);
      if (claim?.status !== 'awaiting-proof' || claim.expiresAt <= now()) throw new HttpError(409, 'No pending claim');
      const campaign = findCampaign(claim.campaign);
      const membership = campaign && verifyMembership(payload, campaign);
      if (!membership) throw new HttpError(422, 'Proof did not match the campaign');
      // Only the keyed nullifier is kept. The account ID is dropped here.
      const nullifier = voucherNullifier(nullifierSecret, campaignIdOf(campaign), {
        wallet: claim.wallet, accountId: membership.accountId,
      });
      store.set({ ...claim, nullifier, status: 'issuing', retryUntil: now() + ISSUE_RETRY_WINDOW });
      issue(claim.id);
      return [202, { accepted: true }];
    },
  };

  const server = createServer(async (req, res) => {
    const { origin } = req.headers;
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'Origin' };
    const reply = (status, data) => {
      res.writeHead(status, headers);
      res.end(data === undefined ? undefined : JSON.stringify(data));
    };
    if (origin && !allowedOrigins.includes(origin)) return reply(403, { error: 'Origin not allowed' });
    if (origin) headers['access-control-allow-origin'] = origin;
    if (req.method === 'OPTIONS') {
      headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
      headers['access-control-allow-headers'] = 'content-type';
      return reply(204);
    }
    try {
      const path = (req.url ?? '/').split('?')[0];
      const claimId = path.match(/^\/claims\/([0-9a-f-]{36})(?=\/|$)/)?.[1];
      const route = routes[`${req.method} ${claimId ? path.replace(claimId, ':id') : path}`];
      if (!route) throw new HttpError(404, 'Not found');
      if (req.method === 'POST' && path.startsWith('/claims')) limitPosts(req.socket.remoteAddress);
      reply(...await route(req, claimId));
    } catch (error) {
      if (!(error instanceof HttpError)) log.error('Request failed:', error?.message);
      reply(error.status ?? 500, { error: error instanceof HttpError ? error.message : 'Internal error' });
    }
  });

  const housekeeping = setInterval(() => { posts.clear(); prune(); }, MINUTE);
  housekeeping.unref();
  server.on('close', () => {
    closed = true;
    clearInterval(housekeeping);
    timers.forEach(clearTimeout);
  });

  for (const { id, status } of store.values()) if (status === 'issuing') issue(id);
  return server;
}
