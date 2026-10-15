import { Contract } from 'ethers';
import { assertSepolia, sepoliaProvider } from './sepolia-rpc.mjs';

try {
  await assertSepolia();
  const address = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
  const token = new Contract(address, [
    'function decimals() view returns (uint8)',
    'function symbol() view returns (string)',
  ], sepoliaProvider);
  const [code, decimals, symbol] = await Promise.all([
    sepoliaProvider.getCode(address), token.decimals(), token.symbol(),
  ]);
  if (code === '0x' || Number(decimals) !== 6 || symbol !== 'USDC') throw new Error('Unexpected token metadata.');
  const block = await sepoliaProvider.getBlockNumber();
  process.stdout.write(`Sepolia RPC connected (chain ID 11155111, block ${block}); USDC contract verified (6 decimals).\n`);
} catch {
  process.stderr.write('Sepolia RPC check failed. Verify the Alchemy key and network access.\n');
  process.exitCode = 1;
}
