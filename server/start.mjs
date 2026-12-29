import { resolve } from 'node:path';
import { Contract } from 'ethers';
import { campaigns } from '../campaigns/index.mjs';
import { connect, readDeployment, stateDir } from '../scripts/chain.mjs';
import { registryAbi, signVoucher } from '../shared/voucher.mjs';
import { createIssuer } from './issuer.mjs';
import { ClaimStore } from './store.mjs';

const { chainId, provider, wallet } = await connect();
const deployment = await readDeployment(chainId);
const { RIVALSWITCH_WEBHOOK_TOKEN: webhookToken, RIVALSWITCH_NULLIFIER_SECRET: nullifierSecret } = process.env;
if (!(webhookToken?.length >= 32) || !(nullifierSecret?.length >= 32)) {
  throw new Error('Webhook token or nullifier secret is missing. Run npm run verifier:config first.');
}

const signer = wallet();
const registry = new Contract(deployment.registry, registryAbi, provider);
if (await registry.issuer() !== signer.address) throw new Error('Issuer key does not match the deployed registry.');

const server = createIssuer({
  chainId,
  campaigns: campaigns.filter(({ slug }) => deployment.campaigns.includes(slug)),
  webhookToken,
  nullifierSecret,
  // A new deployment starts with its own file, since old claims do not apply to it.
  store: new ClaimStore(resolve(stateDir, `claims-${deployment.registry.toLowerCase()}.json`)),
  allowedOrigins: ['http://127.0.0.1:4173', 'http://localhost:4173'],
  sign: (voucher) => signVoucher(signer, deployment, voucher),
  readNullifier: async (campaignId, nullifier) => {
    const [used, generation] = await Promise.all([
      registry.usedNullifiers(campaignId, nullifier),
      registry.nullifierGeneration(campaignId, nullifier),
    ]);
    return { used, generation: Number(generation) };
  },
});

const port = Number(process.env.RIVALSWITCH_ISSUER_PORT || 4174);
// The verifier container reaches this process through host.docker.internal, which
// does not reach a listener bound only to the host loopback interface.
const host = process.env.RIVALSWITCH_ISSUER_HOST || '0.0.0.0';
server.listen(port, host, () => console.log(`RivalSwitch issuer listening on ${host}:${port} (chain ${chainId})`));
