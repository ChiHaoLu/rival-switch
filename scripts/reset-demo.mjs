import { parseArgs } from 'node:util';
import { Contract, getAddress } from 'ethers';
import { campaignBySlug, campaigns } from '../campaigns/index.mjs';
import { voucherNullifier } from '../server/nullifier.mjs';
import { campaignIdOf, registryAbi } from '../shared/voucher.mjs';
import { connect, readDeployment } from './chain.mjs';

const { values } = parseArgs({
  options: { wallet: { type: 'string' }, account: { type: 'string' }, campaign: { type: 'string' } },
});
const campaign = values.campaign ? campaignBySlug(values.campaign) : campaigns[0];
if (!campaign) throw new Error(`Unknown campaign ${values.campaign}.`);
if (campaign.accountIdPath && !values.account) {
  throw new Error('This campaign limits claims per account. Pass --account ACCOUNT_ID.');
}
const secret = process.env.RIVALSWITCH_NULLIFIER_SECRET;
const { chainId, provider, wallet } = await connect();
if (!secret || secret.length < 32) throw new Error('Run npm run verifier:config first.');
const deployment = await readDeployment(chainId);
const signer = wallet();
const registry = new Contract(deployment.registry, registryAbi, signer);
if (await registry.issuer() !== signer.address) throw new Error('Only the deployed issuer can reset demo vouchers.');

const campaignId = campaignIdOf(campaign);
const claimant = getAddress(values.wallet ?? signer.address);
const nullifier = voucherNullifier(secret, campaignId, { wallet: claimant, accountId: values.account ?? null });
const receipt = await (await registry.resetForDemo(campaignId, nullifier)).wait();
if (await registry.usedNullifiers(campaignId, nullifier)) throw new Error('Reset verification failed.');
provider.destroy();
console.log(`Reset ${campaign.slug} for ${campaign.accountIdPath ? 'the given account' : claimant}: ${receipt.hash}`);
console.log('Earlier vouchers are now invalid. Reload RivalSwitch and prove the membership again.');
