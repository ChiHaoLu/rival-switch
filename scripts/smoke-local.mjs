import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Contract, JsonRpcProvider, NonceManager, Wallet, parseEther } from 'ethers';

const root = resolve(import.meta.dirname, '..');
const config = JSON.parse(await readFile(resolve(root, 'web/deployment.json'), 'utf8'));
const provider = new JsonRpcProvider(config.rpcUrl);
if ((await provider.getNetwork()).chainId !== 31337n) throw new Error('Expected local Anvil chain.');

// Fund a fresh disposable wallet from Anvil's published first account.
const funder = new NonceManager(new Wallet('0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', provider));
const buyer = new NonceManager(Wallet.createRandom().connect(provider));
const buyerAddress = await buyer.getAddress();
await (await funder.sendTransaction({ to: buyerAddress, value: parseEther('0.01') })).wait();
const registry = new Contract(config.registry, [
  'function issueDemo(bytes32) returns (bytes32)',
  'function isEligible(bytes32,address,bytes32) view returns (bool)',
  'event VoucherIssued(bytes32 indexed uid,bytes32 indexed campaignId,address indexed recipient,bytes32 nullifier,uint64 expiresAt)',
], buyer);
const token = new Contract(config.token, [
  'function faucet()',
  'function approve(address,uint256) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
], buyer);
const checkout = new Contract(config.checkout, [
  'function buyWithOffer(bytes32)',
], buyer);

const receipt = await (await registry.issueDemo(config.campaignId)).wait();
const issued = receipt.logs.map((log) => { try { return registry.interface.parseLog(log); } catch { return null; } }).find((event) => event?.name === 'VoucherIssued');
if (!issued) throw new Error('VoucherIssued event missing.');
const uid = issued.args.uid;
if (!await registry.isEligible(uid, buyerAddress, config.campaignId)) throw new Error('New voucher is not eligible.');

await (await token.faucet()).wait();
await (await token.approve(config.checkout, 100_000)).wait();
await (await checkout.buyWithOffer(uid)).wait();

if (await registry.isEligible(uid, buyerAddress, config.campaignId)) throw new Error('Voucher still eligible after purchase.');
try {
  await (await checkout.buyWithOffer(uid)).wait();
  throw new Error('Replay unexpectedly succeeded.');
} catch (error) {
  if (error.message === 'Replay unexpectedly succeeded.') throw error;
}
process.stdout.write(`End-to-end local checkout passed. Voucher ${uid} was consumed after payment.\n`);
