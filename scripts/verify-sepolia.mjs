import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Contract, ZeroHash, formatUnits } from 'ethers';
import { assertSepolia, sepoliaProvider } from './sepolia-rpc.mjs';

const root = resolve(import.meta.dirname, '..');
const config = JSON.parse(await readFile(resolve(root, 'web/deployment.json'), 'utf8'));
await assertSepolia();
const expectedToken = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
if (config.chainId !== 11155111 || config.token.toLowerCase() !== expectedToken.toLowerCase()) {
  throw new Error('Deployment file does not target Sepolia USDC.');
}

const registry = new Contract(config.registry, [
  'function issuer() view returns (address)',
  'function authorizedCheckout(address) view returns (bool)',
  'function isReset(bytes32 uid) view returns (bool)',
], sepoliaProvider);
const checkout = new Contract(config.checkout, [
  'function registry() view returns (address)',
  'function token() view returns (address)',
  'function merchant() view returns (address)',
  'function campaignId() view returns (bytes32)',
  'function regularPrice() view returns (uint256)',
  'function offerPrice() view returns (uint256)',
], sepoliaProvider);
const token = new Contract(expectedToken, [
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
], sepoliaProvider);

const [registryCode, checkoutCode, issuer, authorized, registryAddress, tokenAddress, merchant,
  campaignId, regularPrice, offerPrice, decimals, symbol] = await Promise.all([
  sepoliaProvider.getCode(config.registry),
  sepoliaProvider.getCode(config.checkout),
  registry.issuer(),
  registry.authorizedCheckout(config.checkout),
  checkout.registry(),
  checkout.token(),
  checkout.merchant(),
  checkout.campaignId(),
  checkout.regularPrice(),
  checkout.offerPrice(),
  token.decimals(),
  token.symbol(),
]);
if (registryCode === '0x' || checkoutCode === '0x'
  || registryAddress.toLowerCase() !== config.registry.toLowerCase()
  || tokenAddress.toLowerCase() !== expectedToken.toLowerCase()
  || campaignId !== config.campaignId || !authorized
  || issuer.toLowerCase() !== merchant.toLowerCase()
  || Number(decimals) !== 6 || symbol !== 'USDC'
  || regularPrice !== 150_000n || offerPrice !== 100_000n) {
  throw new Error('Sepolia deployment verification failed.');
}
if (config.resettable && await registry.isReset(ZeroHash)) {
  throw new Error('Resettable registry validation failed.');
}
process.stdout.write(`Verified Sepolia registry ${config.registry} and checkout ${config.checkout}.\n`);
process.stdout.write(`Merchant/issuer: ${merchant}; USDC: ${tokenAddress}.\n`);
process.stdout.write(`Regular ${formatUnits(regularPrice, 6)} sepUSDC; offer ${formatUnits(offerPrice, 6)} sepUSDC.\n`);
