import assert from 'node:assert/strict';
import test from 'node:test';
import { isUberOneWebhook, HUB_TARGET } from './proof.mjs';

const valid = {
  server_name: 'www.ubereats.com',
  results: [
    { type: 'SENT', part: 'METHOD', value: 'POST' },
    { type: 'SENT', part: 'REQUEST_TARGET', value: HUB_TARGET },
    { type: 'SENT', part: 'BODY', value: '"entryPoint":"SETTINGS"' },
    { type: 'RECV', part: 'STATUS_CODE', value: '200' },
    { type: 'RECV', part: 'BODY', value: '"membershipStatus":"MEMBER"' },
    { type: 'RECV', part: 'BODY', value: '"membershipBranding":"UBER_ONE"' },
  ],
};

test('accepts the selectively revealed Uber One member markers, including trial members', () => {
  assert.equal(isUberOneWebhook(valid), true);
});

for (const [name, mutate] of [
  ['wrong host', (data) => { data.server_name = 'example.com'; }],
  ['wrong endpoint', (data) => { data.results[1].value = '/other'; }],
  ['failed HTTP status', (data) => { data.results[3].value = '400'; }],
  ['nonmember', (data) => { data.results[4].value = '"membershipStatus":"NON_MEMBER"'; }],
  ['wrong brand', (data) => { data.results[5].value = '"membershipBranding":"OTHER"'; }],
  ['duplicate member marker', (data) => { data.results.push({ ...data.results[4] }); }],
]) {
  test(`rejects ${name}`, () => {
    const data = structuredClone(valid);
    mutate(data);
    assert.equal(isUberOneWebhook(data), false);
  });
}
