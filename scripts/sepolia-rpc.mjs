import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { JsonRpcProvider } from 'ethers';

const root = resolve(import.meta.dirname, '..');
const envFile = resolve(root, '.env.local');
if (existsSync(envFile)) loadEnvFile(envFile);

const key = process.env.ALCHEMY_SEPOLIA_API_KEY;
if (!key) throw new Error('Missing ALCHEMY_SEPOLIA_API_KEY in .env.local or the environment.');

export const sepoliaProvider = new JsonRpcProvider(`https://eth-sepolia.g.alchemy.com/v2/${key}`);
export async function assertSepolia() {
  try {
    const network = await sepoliaProvider.getNetwork();
    if (network.chainId !== 11155111n) throw new Error('Wrong chain ID.');
    return network;
  } catch {
    throw new Error('Alchemy Sepolia connection failed. Check the API key and network access.');
  }
}
