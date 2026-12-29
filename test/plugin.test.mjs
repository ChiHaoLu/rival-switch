import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { campaigns } from '../campaigns/index.mjs';
import { buildPlugin } from '../web/plugin.mjs';

const [campaign] = campaigns;
const template = readFileSync(new URL('../plugins/membership.tlsn', import.meta.url), 'utf8');

// Stands in for the extension's sandbox: hooks are globals and state is a map.
function load(headers, prove) {
  const state = new Map();
  const finished = [];
  const element = (type) => (options, children) => ({ type, options, children });
  const env = {
    div: element('div'), button: element('button'),
    useHeaders: (select) => select(headers), useEffect: () => {}, openWindow: async () => {},
    useState: (key, initial) => state.has(key) ? state.get(key) : initial,
    setState: (key, value) => state.set(key, value),
    prove, done: async (result) => { finished.push(result); },
  };
  const code = buildPlugin(template, campaign).replace(/export default/, 'return');
  const plugin = new Function(...Object.keys(env), code)(...Object.values(env));
  plugin.main();
  return { plugin, state, finished };
}

const url = `https://${campaign.request.host}${campaign.request.target}`;
const requestHeaders = [
  { name: 'Cookie', value: 'sid=secret' },
  { name: 'X-CSRF-Token', value: 'token' },
  { name: 'Accept-Encoding', value: 'br' },
  { name: 'Referer', value: 'https://www.ubereats.com/' },
];
const captured = [{ method: 'POST', url, requestHeaders }];

test('replays the captured request and never asks to reveal headers', async () => {
  const calls = [];
  const { plugin, finished } = load(captured, async (...args) => { calls.push(args); return { results: [] }; });
  await plugin.generateProof();
  const [[request, options]] = calls;
  assert.equal(request.url, url);
  assert.equal(request.body, campaign.request.body);
  assert.equal(request.headers.cookie, 'sid=secret');
  assert.equal(request.headers['Accept-Encoding'], 'identity');
  assert.equal(request.headers['accept-encoding'], undefined);
  assert.ok(options.handlers.every(({ part }) => part !== 'HEADERS' && part !== 'ALL'));
  assert.deepEqual(finished, [{ results: [] }]);
});

test('its permissions cover exactly the campaign request', () => {
  const { plugin } = load(captured, async () => {});
  assert.deepEqual(plugin.config.urls, ['https://www.ubereats.com/*']);
  assert.deepEqual(plugin.config.requests, [{
    method: 'POST', host: 'www.ubereats.com', pathname: '/_p/api/getMembershipHubV1', verifierUrl: 'http://127.0.0.1:7047',
  }]);
});

test('waits for the login headers', async () => {
  const prove = async () => assert.fail('must not prove');
  await load([], prove).plugin.generateProof();
  await load([{ method: 'POST', url, requestHeaders: requestHeaders.slice(1) }], prove).plugin.generateProof();
  await load([{ method: 'POST', url: `${url.split('?')[0]}Other`, requestHeaders }], prove).plugin.generateProof();
});

test('reports a category but not the raw error', async () => {
  const { plugin, finished, state } = load(captured, async () => { throw new Error("JSON path 'x' not found; cookie sid=secret"); });
  await plugin.generateProof();
  assert.equal(finished[0].category, 'RESPONSE_FIELDS');
  assert.ok(!JSON.stringify([finished, ...state]).includes('sid=secret'));
});
