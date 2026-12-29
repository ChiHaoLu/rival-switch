import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { JsonRpcProvider, Wallet } from 'ethers';

export const root = resolve(import.meta.dirname, '..');
const envFile = resolve(root, '.env.local');
if (existsSync(envFile)) loadEnvFile(envFile);
// The end-to-end test overrides both so it never touches a real deployment.
const deploymentFile = process.env.RIVALSWITCH_DEPLOYMENT_FILE || resolve(root, 'web/deployment.json');
export const stateDir = process.env.RIVALSWITCH_STATE_DIR || resolve(root, '.local');

// Anvil's published first account. Never use it outside a local chain.
const ANVIL_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const ANVIL_URL = process.env.RIVALSWITCH_LOCAL_RPC || 'http://127.0.0.1:8545';
export const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

function required(name) {
  if (!process.env[name]) throw new Error(`Set ${name} in .env.local.`);
  return process.env[name];
}

/** Connects to Sepolia, or to Anvil when RIVALSWITCH_NETWORK=local. */
export async function connect() {
  const local = process.env.RIVALSWITCH_NETWORK === 'local';
  const chainId = local ? 31337 : 11155111;
  const url = local ? ANVIL_URL : `https://eth-sepolia.g.alchemy.com/v2/${required('ALCHEMY_SEPOLIA_API_KEY')}`;
  const provider = new JsonRpcProvider(url, chainId, { staticNetwork: true });
  let actual;
  try {
    actual = Number(await provider.send('eth_chainId', []));
  } catch {
    provider.destroy();
    // The Sepolia URL contains the API key, so leave it out of the message.
    throw new Error(local ? `Anvil is not running on ${ANVIL_URL}.` : 'Sepolia connection failed. Check the Alchemy key and network access.');
  }
  if (actual !== chainId) throw new Error(`Expected chain ID ${chainId}, got ${actual}.`);
  const wallet = () => new Wallet(local ? ANVIL_KEY : required('SEPOLIA_DEPLOYER_PRIVATE_KEY'), provider);
  return { local, chainId, provider, wallet };
}

export async function readDeployment(chainId) {
  let deployment;
  try {
    deployment = JSON.parse(await readFile(deploymentFile, 'utf8'));
  } catch {
    throw new Error('web/deployment.json is missing. Deploy the contracts first.');
  }
  if (deployment.chainId !== chainId || !Array.isArray(deployment.campaigns)) {
    throw new Error(`web/deployment.json is not a current deployment on chain ${chainId}. Deploy again.`);
  }
  return deployment;
}

export const writeDeployment = (deployment) => writeFile(deploymentFile, `${JSON.stringify(deployment, null, 2)}\n`);
