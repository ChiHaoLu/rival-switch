import { Contract, parseUnits } from 'ethers';
import { campaigns } from '../campaigns/index.mjs';
import { campaignIdOf, checkoutAbi, registryAbi } from '../shared/voucher.mjs';
import { connect, readDeployment } from './chain.mjs';

const { chainId, provider } = await connect();
const deployment = await readDeployment(chainId);
const registry = new Contract(deployment.registry, registryAbi, provider);
const checkout = new Contract(deployment.checkout, checkoutAbi, provider);

const failures = [];
const check = (label, passed) => { if (!passed) failures.push(label); };
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
check('checkout is authorized', await registry.authorizedCheckout(deployment.checkout));
check('checkout uses the registry', same(await checkout.registry(), deployment.registry));
check('checkout uses the token', same(await checkout.token(), deployment.token));
check('regular price matches', await checkout.regularPrice() === parseUnits(deployment.regularPrice, 6));
for (const campaign of campaigns) {
  const price = await checkout.offerPrice(campaignIdOf(campaign));
  check(`${campaign.slug} price matches`, price === parseUnits(campaign.offerPrice, 6));
}
provider.destroy();
if (failures.length) throw new Error(`Deployment check failed: ${failures.join('; ')}.`);
console.log(`Verified registry ${deployment.registry} and checkout ${deployment.checkout} on chain ${chainId}.`);
console.log(`${campaigns.length} campaign(s) match the local configuration.`);
