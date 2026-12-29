import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Contract, ContractFactory, NonceManager, formatEther, parseUnits } from 'ethers';
import { campaigns } from '../campaigns/index.mjs';
import { campaignIdOf } from '../shared/voucher.mjs';
import { SEPOLIA_USDC, connect, root, writeDeployment } from './chain.mjs';

const REGULAR_PRICE = '0.15';
const { local, chainId, provider, wallet } = await connect();
const signer = new NonceManager(wallet());
const issuer = await signer.getAddress();
const balance = await provider.getBalance(issuer);
if (balance === 0n) throw new Error(`Deployer ${issuer} needs ETH for gas.`);
console.log(`Deploying to chain ${chainId} from ${issuer} (${formatEther(balance)} ETH).`);

async function deploy(name, args) {
  const artifact = JSON.parse(await readFile(resolve(root, `out/${name}.sol/${name}.json`), 'utf8'));
  const contract = await new ContractFactory(artifact.abi, artifact.bytecode.object, signer).deploy(...args);
  await contract.waitForDeployment();
  console.log(`${name}: ${await contract.getAddress()}`);
  return contract;
}

let token = SEPOLIA_USDC;
if (local) {
  token = await (await deploy('MockUSDC', [])).getAddress();
} else {
  const usdc = new Contract(token, ['function decimals() view returns (uint8)', 'function symbol() view returns (string)'], provider);
  if (await usdc.symbol() !== 'USDC' || await usdc.decimals() !== 6n) throw new Error('Circle Sepolia USDC check failed.');
}
const registry = await deploy('ResettableRegistry', [issuer]);
const checkout = await deploy('ImFoodieCheckout', [await registry.getAddress(), token, issuer, parseUnits(REGULAR_PRICE, 6)]);
await (await registry.setAuthorizedCheckout(await checkout.getAddress(), true)).wait();
for (const campaign of campaigns) {
  await (await checkout.setOffer(campaignIdOf(campaign), parseUnits(campaign.offerPrice, 6))).wait();
  console.log(`Offer ${campaign.slug}: ${campaign.offerPrice}`);
}

await writeDeployment({
  chainId,
  registry: await registry.getAddress(),
  checkout: await checkout.getAddress(),
  token,
  currency: local ? 'rsUSD' : 'sepUSDC',
  regularPrice: REGULAR_PRICE,
  campaigns: campaigns.map(({ slug }) => slug),
});
console.log('Saved web/deployment.json.');
provider.destroy();
