import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ContractFactory, JsonRpcProvider, NonceManager, Wallet, id } from 'ethers';

const root = resolve(import.meta.dirname, '..');
const provider = new JsonRpcProvider('http://127.0.0.1:8545');
const network = await provider.getNetwork();
if (network.chainId !== 31337n) {
  throw new Error('Local deployment only: expected Anvil chain ID 31337.');
}

// Anvil's published first account; never use this key outside a local dev chain.
const localDevKey = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const signer = new NonceManager(new Wallet(localDevKey, provider));
const issuerAddress = await signer.getAddress();
const artifact = async (name) => JSON.parse(await readFile(resolve(root, `out/${name}.sol/${name}.json`), 'utf8'));
const deploy = async (name, args) => {
  const contractArtifact = await artifact(name);
  const factory = new ContractFactory(contractArtifact.abi, contractArtifact.bytecode.object, signer);
  const contract = await factory.deploy(...args);
  await contract.waitForDeployment();
  return contract;
};

const campaignId = id('imfoodie-uber-one-switch-v1');
const registry = await deploy('DemoRegistry', [issuerAddress]);
const token = await deploy('MockUSDC', []);
const checkout = await deploy('ImFoodieCheckout', [
  await registry.getAddress(),
  await token.getAddress(),
  issuerAddress,
  campaignId,
  150_000,
  100_000,
]);
await (await registry.setAuthorizedCheckout(await checkout.getAddress(), true)).wait();

const deployment = {
  chainId: 31337,
  rpcUrl: 'http://127.0.0.1:8545',
  campaignId,
  registry: await registry.getAddress(),
  token: await token.getAddress(),
  checkout: await checkout.getAddress(),
  currency: 'rsUSD',
  regularPrice: '0.15',
  offerPrice: '0.1',
  demo: true,
};
await writeFile(resolve(root, 'web/deployment.json'), `${JSON.stringify(deployment, null, 2)}\n`);
process.stdout.write(`Local contracts deployed; web/deployment.json updated.\n`);
process.stdout.write(`Registry: ${deployment.registry}\nCheckout: ${deployment.checkout}\nToken: ${deployment.token}\n`);
