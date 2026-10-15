import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Contract, ContractFactory, NonceManager, Wallet, formatEther, id } from 'ethers';
import { assertSepolia, sepoliaProvider } from './sepolia-rpc.mjs';

const root = resolve(import.meta.dirname, '..');
await assertSepolia();
const usdc = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const token = new Contract(usdc, ['function decimals() view returns (uint8)', 'function symbol() view returns (string)'], sepoliaProvider);
if (await sepoliaProvider.getCode(usdc) === '0x' || Number(await token.decimals()) !== 6 || await token.symbol() !== 'USDC') {
  throw new Error('Circle Sepolia USDC check failed.');
}
const privateKey = process.env.SEPOLIA_DEPLOYER_PRIVATE_KEY;
if (!privateKey) throw new Error('Set SEPOLIA_DEPLOYER_PRIVATE_KEY in .env.local.');
const signer = new NonceManager(new Wallet(privateKey, sepoliaProvider));
const issuer = await signer.getAddress();
const balance = await sepoliaProvider.getBalance(issuer);
if (balance === 0n) throw new Error('Issuer wallet needs Sepolia ETH.');
console.log(`Deploying issuer-only contracts from ${issuer} (${formatEther(balance)} Sepolia ETH).`);

async function deploy(name, args) {
  const artifact = JSON.parse(await readFile(resolve(root, `out/${name}.sol/${name}.json`), 'utf8'));
  const contract = await new ContractFactory(artifact.abi, artifact.bytecode.object, signer).deploy(...args);
  await contract.waitForDeployment();
  console.log(`${name}: ${await contract.getAddress()}`);
  return contract;
}

const campaignId = id('imfoodie-uber-one-switch-v1');
const registry = await deploy('SepoliaResettableRegistry', [issuer]);
const checkout = await deploy('ImFoodieCheckout', [
  await registry.getAddress(), usdc, issuer, campaignId, 150_000, 100_000,
]);
await (await registry.setAuthorizedCheckout(await checkout.getAddress(), true)).wait();

const deployment = {
  chainId: 11155111,
  campaignId,
  registry: await registry.getAddress(),
  token: usdc,
  checkout: await checkout.getAddress(),
  currency: 'sepUSDC',
  regularPrice: '0.15',
  offerPrice: '0.1',
  demo: false,
  resettable: true,
};
await writeFile(resolve(root, 'web/deployment.json'), `${JSON.stringify(deployment, null, 2)}\n`);
console.log('Issuer-only Sepolia deployment verified and saved.');
