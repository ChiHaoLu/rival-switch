// Looks for a stable account ID in membership responses saved from DevTools.
// Everything stays on this machine; values are masked before printing.
import { readFile } from 'node:fs/promises';

const files = process.argv.slice(2);
if (files.length < 2) {
  console.error('Usage: npm run find:account-id -- same-account-1.json same-account-2.json [other-account.json]');
  process.exit(1);
}

const ID_LIKE = /^(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{24,64}|\d{8,20})$/i;
function idFields(value, path = [], found = new Map()) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [key, child] of Object.entries(value)) idFields(child, [...path, key], found);
  } else if (typeof value === 'string' && ID_LIKE.test(value)) {
    found.set(path.join('.'), value);
  }
  return found;
}

const [first, second, other] = await Promise.all(files.slice(0, 3).map(async (file) => {
  try { return idFields(JSON.parse(await readFile(file, 'utf8'))); }
  catch (error) { throw new Error(`Cannot read ${file} as JSON: ${error.message}`); }
}));
const stable = [...first].filter(([path, value]) => second.get(path) === value && other?.get(path) !== value);
if (!stable.length) {
  console.log('No stable ID found. Keep accountIdPath: null for this campaign.');
} else {
  console.log(other
    ? 'Same for one account and different for the other:'
    : 'Same in both responses. Compare with another account too, because a plan or city ID also looks like this:');
  for (const [path, value] of stable) console.log(`  ${path}  (${value.slice(0, 4)}…, ${value.length} characters)`);
}
