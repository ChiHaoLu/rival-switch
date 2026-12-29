// Runs deployment, issuer, voucher and checkout against a private Anvil chain.
// Only the TLSNotary proof is simulated, by posting a made-up transcript.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Contract, JsonRpcProvider, NonceManager, Wallet, parseEther } from 'ethers';
import { campaigns } from '../campaigns/index.mjs';
import { checkoutAbi, registryAbi } from '../shared/voucher.mjs';
import { buyWithVoucher, tokenAbi } from '../web/checkout.mjs';
import { readVoucherState } from '../web/voucher-state.mjs';

const root = resolve(import.meta.dirname, '..');
const [campaign] = campaigns;
const dir = await mkdtemp(join(tmpdir(), 'rivalswitch-e2e-'));
const children = [];

const freePort = () => new Promise((done, fail) => {
  const server = createServer().on('error', fail).listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => done(port));
  });
});
async function waitUntil(check, label) {
  for (let i = 0; i < 100; i++) {
    const value = await check().catch(() => null);
    if (value) return value;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

try {
  const [rpcPort, issuerPort] = [await freePort(), await freePort()];
  const rpc = `http://127.0.0.1:${rpcPort}`;
  const api = `http://127.0.0.1:${issuerPort}`;
  const env = {
    ...process.env,
    RIVALSWITCH_NETWORK: 'local', RIVALSWITCH_LOCAL_RPC: rpc,
    RIVALSWITCH_DEPLOYMENT_FILE: join(dir, 'deployment.json'), RIVALSWITCH_STATE_DIR: dir,
    RIVALSWITCH_WEBHOOK_TOKEN: 'w'.repeat(32), RIVALSWITCH_NULLIFIER_SECRET: 'n'.repeat(32),
    RIVALSWITCH_ISSUER_PORT: String(issuerPort), RIVALSWITCH_ISSUER_HOST: '127.0.0.1',
  };
  const script = async (file, ...args) => (await promisify(execFile)(process.execPath, [file, ...args], { cwd: root, env })).stdout;
  const start = (command, args) => {
    const child = spawn(command, args, { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('error', (error) => { console.error(`Cannot start ${command}: ${error.message}`); });
    children.push(child);
  };
  const post = async (path, body, headers) => {
    const response = await fetch(`${api}${path}`, { method: 'POST', body: JSON.stringify(body), headers });
    const data = await response.json();
    assert.ok(response.ok, `${path}: ${response.status} ${data.error}`);
    return data;
  };

  start('anvil', ['--port', String(rpcPort), '--silent']);
  const provider = new JsonRpcProvider(rpc, 31337, { staticNetwork: true, cacheTimeout: -1, pollingInterval: 100 });
  await waitUntil(() => provider.send('eth_chainId', []), 'Anvil');
  await script('scripts/deploy.mjs');
  await script('scripts/verify.mjs');
  const deployment = JSON.parse(await readFile(env.RIVALSWITCH_DEPLOYMENT_FILE, 'utf8'));
  start(process.execPath, ['server/start.mjs']);
  await waitUntil(async () => (await fetch(`${api}/health`)).ok, 'the issuer');

  const funder = new NonceManager(await provider.getSigner(1));
  const buyerWallet = Wallet.createRandom().connect(provider);
  await (await funder.sendTransaction({ to: buyerWallet.address, value: parseEther('1') })).wait();
  const registry = new Contract(deployment.registry, registryAbi, provider);
  const contracts = (signer) => ({
    token: new Contract(deployment.token, [...tokenAbi, 'function faucet()'], signer),
    checkout: new Contract(deployment.checkout, checkoutAbi, signer),
  });
  await (await contracts(buyerWallet).token.faucet()).wait();

  const transcript = JSON.parse(await readFile(join(root, 'test/fixtures/uber-one-transcript.json'), 'utf8'));
  async function claimVoucher() {
    const wallet = buyerWallet.address;
    const request = { wallet, campaign: campaign.slug };
    const { claimId, message, ticket, expiresAt } = await post('/claims', request);
    await post(`/claims/${claimId}/authorize`, { ...request, ticket, expiresAt, signature: await buyerWallet.signMessage(message) });
    await post('/webhook/tlsn', { server_name: campaign.request.host, session: { id: claimId, claimId }, transcript }, { authorization: `Bearer ${env.RIVALSWITCH_WEBHOOK_TOKEN}` });
    return waitUntil(async () => {
      const claim = await (await fetch(`${api}/claims/${claimId}`)).json();
      return ['issued', 'error'].includes(claim.status) && claim;
    }, 'the voucher');
  }
  const status = async (claim) => (await readVoucherState({ registry, claim, blockTag: 'latest' })).status;
  const buy = (signer, claim) => buyWithVoucher({ signer, ...contracts(signer), claim, campaign, chainId: 31337 });

  const first = await claimVoucher();
  assert.equal(first.uid, await registry.hashVoucher(first.voucher));
  assert.equal(await status(first), 'available');
  const nonce = await provider.getTransactionCount(buyerWallet.address);
  await (await buy(buyerWallet, first)).wait();
  assert.equal(await provider.getTransactionCount(buyerWallet.address), nonce + 1, 'permit checkout must take one transaction');
  assert.equal(await status(first), 'used');
  await assert.rejects(buy(buyerWallet, first));
  console.log('ok - permit checkout pays and redeems in one transaction');

  assert.deepEqual((({ status, reason }) => ({ status, reason }))(await claimVoucher()), { status: 'error', reason: 'already-redeemed' });
  console.log('ok - a redeemed membership cannot claim again');

  await script('scripts/reset-demo.mjs', '--wallet', buyerWallet.address);
  assert.equal(await status(first), 'reset');
  const second = await claimVoucher();
  // A wallet without typed-data signing falls back to approve + pay.
  const basic = new Proxy(buyerWallet, {
    get(target, key) {
      if (key === 'signTypedData') return async () => { throw new Error('unsupported'); };
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  await (await buy(basic, second)).wait();
  assert.equal(await status(second), 'used');
  console.log('ok - reset allows a new claim, and approve + pay still works');
  provider.destroy();
} finally {
  for (const child of children) child.kill();
  await rm(dir, { recursive: true, force: true });
}
