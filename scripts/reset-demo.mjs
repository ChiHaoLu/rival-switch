import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Contract, Wallet, getAddress } from 'ethers';
import { assertSepolia, sepoliaProvider } from './sepolia-rpc.mjs';
import { voucherNullifier } from '../server/nullifier.mjs';

const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && args[0] === '--wallet')) {
  throw new Error('Usage: npm run demo:reset [-- --wallet 0xADDRESS]');
}
await assertSepolia();
const root = resolve(import.meta.dirname, '..');
const config = JSON.parse(await readFile(resolve(root, 'web/deployment.json'), 'utf8'));
if (config.chainId !== 11155111 || config.demo !== false || !config.resettable) {
  throw new Error('This deployment cannot reset vouchers. Run forge build and npm run deploy:verified first.');
}
const { SEPOLIA_DEPLOYER_PRIVATE_KEY: key, RIVALSWITCH_NULLIFIER_SECRET: secret } = process.env;
if (!key || !secret || secret.length < 32) throw new Error('Issuer key or nullifier secret missing in .env.local.');
const signer = new Wallet(key, sepoliaProvider);
const wallet = getAddress(args[1] || signer.address);
const registry = new Contract(config.registry, [
  'function issuer() view returns (address)',
  'function resetForDemo(bytes32 campaignId,bytes32 nullifier)',
  'function nullifierGeneration(bytes32 campaignId,bytes32 nullifier) view returns (uint256)',
  'function usedNullifiers(bytes32 campaignId,bytes32 nullifier) view returns (bool)',
], signer);
if (getAddress(await registry.issuer()) !== signer.address) throw new Error('Only the deployed issuer can reset demo vouchers.');
const nullifier = voucherNullifier(secret, config.campaignId, wallet);
const before = await registry.nullifierGeneration(config.campaignId, nullifier);
console.log(`Resetting Sepolia demo vouchers for ${wallet} on ${config.registry}.`);
const receipt = await (await registry.resetForDemo(config.campaignId, nullifier)).wait();
const after = await registry.nullifierGeneration(config.campaignId, nullifier);
if (after !== before + 1n || await registry.usedNullifiers(config.campaignId, nullifier)) {
  throw new Error('Reset verification failed.');
}
console.log(`Reset confirmed: ${receipt.hash}`);
console.log('Old vouchers are invalid. Refresh RivalSwitch, connect the same wallet, and verify Uber One again.');
console.log('Historical transactions and USDC payments are not erased or refunded.');
