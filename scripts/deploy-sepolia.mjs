import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Contract, ContractFactory, NonceManager, Wallet, formatEther, id } from 'ethers';
import { assertSepolia, sepoliaProvider } from './sepolia-rpc.mjs';

const root = resolve(import.meta.dirname, '..');
await assertSepolia();
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const token = new Contract(SEPOLIA_USDC, [
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
], sepoliaProvider);
const [tokenCode, decimals, symbol] = await Promise.all([
  sepoliaProvider.getCode(SEPOLIA_USDC), token.decimals(), token.symbol(),
]);
if (tokenCode === '0x' || Number(decimals) !== 6 || symbol !== 'USDC') {
  throw new Error('Sepolia USDC contract check failed; deployment stopped.');
}

const privateKey = process.env.SEPOLIA_DEPLOYER_PRIVATE_KEY;
if (!privateKey) throw new Error('Set SEPOLIA_DEPLOYER_PRIVATE_KEY in the shell to deploy. Do not save it in this project.');
const signer = new NonceManager(new Wallet(privateKey, sepoliaProvider));
const issuerAddress = await signer.getAddress();
const balance = await sepoliaProvider.getBalance(issuerAddress);
if (balance === 0n) throw new Error(`Deployer ${issuerAddress} needs Sepolia ETH for gas.`);
process.stdout.write(`Deploying from ${issuerAddress} (${formatEther(balance)} Sepolia ETH).\n`);

const artifact = async (name) => JSON.parse(await readFile(resolve(root, `out/${name}.sol/${name}.json`), 'utf8'));
const deploy = async (name, args) => {
  const contractArtifact = await artifact(name);
  const factory = new ContractFactory(contractArtifact.abi, contractArtifact.bytecode.object, signer);
  const contract = await factory.deploy(...args);
  await contract.waitForDeployment();
  process.stdout.write(`${name}: ${await contract.getAddress()}\n`);
  return contract;
};

const campaignId = id('imfoodie-uber-one-switch-v1');
const registry = await deploy('SepoliaDemoRegistry', [issuerAddress]);
const checkout = await deploy('ImFoodieCheckout', [
  await registry.getAddress(),
  SEPOLIA_USDC,
  issuerAddress,
  campaignId,
  150_000,
  100_000,
]);
await (await registry.setAuthorizedCheckout(await checkout.getAddress(), true)).wait();

const deployment = {
  chainId: 11155111,
  campaignId,
  registry: await registry.getAddress(),
  token: SEPOLIA_USDC,
  checkout: await checkout.getAddress(),
  currency: 'sepUSDC',
  regularPrice: '0.15',
  offerPrice: '0.1',
  demo: true,
};
await writeFile(resolve(root, 'web/deployment.json'), `${JSON.stringify(deployment, null, 2)}\n`);
process.stdout.write('Sepolia deployment complete; web/deployment.json updated.\n');
