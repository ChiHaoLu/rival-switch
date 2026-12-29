import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { campaigns } from '../campaigns/index.mjs';
import { validateCampaign } from '../shared/proof-spec.mjs';
import { verifyMembership } from '../server/transcript.mjs';

// Fixtures hold made-up responses, redacted by TLSNotary's own range code
// (sdk-core v0.1.0-alpha.15) with the handlers from shared/proof-spec.mjs.
const fixture = (name) => JSON.parse(readFileSync(new URL(`fixtures/${name}.json`, import.meta.url)));
const [uberOne] = campaigns;
const META = 'data.body.membershipHubViewData.membershipHubViewResponse.membershipAnalyticsMeta';
const withAccount = validateCampaign({ ...uberOne, accountIdPath: `${META}.userUuid` });
const payload = (transcript, extra) => ({ server_name: uberOne.request.host, transcript, ...extra });
const verify = (edit, campaign = uberOne) => {
  const transcript = fixture(campaign.accountIdPath ? 'uber-one-account-transcript' : 'uber-one-transcript');
  return verifyMembership(payload({ ...transcript, ...edit?.(transcript) }), campaign);
};

test('accepts a genuine redacted transcript, including trial members', () => {
  assert.deepEqual(verify(), { accountId: null });
});

test('returns the account ID when the campaign asks for one', () => {
  assert.deepEqual(verify(null, withAccount), { accountId: '11111111-2222-4333-8444-555555555555' });
  assert.equal(verifyMembership(payload(fixture('uber-one-transcript')), withAccount), null);
});

test('ignores prover-supplied labels', () => {
  const results = [
    { type: 'RECV', part: 'BODY', value: '"membershipStatus":"MEMBER"' },
    { type: 'RECV', part: 'BODY', value: '"membershipBranding":"UBER_ONE"' },
  ];
  assert.equal(verifyMembership(payload(undefined, { results }), uberOne), null);
  const { sent, recv } = fixture('uber-one-transcript');
  const transcript = { sent, recv: recv.replace('"MEMBER"', '"NON_MEMBER"') };
  assert.equal(verifyMembership(payload(transcript, { results }), uberOne), null);
});

const recvEdit = (from, to) => ({ recv }) => {
  assert.ok(recv.includes(from));
  return { recv: recv.replace(from, to) };
};
for (const [name, edit] of [
  ['another endpoint', ({ sent }) => ({ sent: sent.replace('getMembershipHubV1', 'getSomethingElse') })],
  ['a longer endpoint path', ({ sent }) => ({ sent: sent.replace('localeCode=tw-en', 'localeCode=tw-en&x=1') })],
  ['a request line that is not at the start', ({ sent }) => ({ sent: `\0${sent}` })],
  ['another request body', ({ sent }) => ({ sent: sent.replace('SETTINGS', 'OTHER') })],
  ['a failed response', recvEdit('200 OK', '400 Bad Request')],
  ['a status line that is not at the start', ({ recv }) => ({ recv: `\0${recv}` })],
  ['a non-member', recvEdit('"MEMBER"', '"NON_MEMBER"')],
  ['another brand', recvEdit('"UBER_ONE"', '"OTHER"')],
  ['a repeated field', ({ recv }) => ({ recv: `${recv}"membershipStatus":"MEMBER"\0` })],
  ['a field quoted inside a JSON string', recvEdit('"membershipStatus":"MEMBER"', '"membershipStatus\\":\\"MEMBER\\"')],
  ['a missing parent key', recvEdit('"membershipAnalyticsMeta":', '\0')],
  ['a parent key with another name', recvEdit('"membershipAnalyticsMeta":', '"upsellMeta":')],
  ['a field before its parent', ({ recv }) => ({
    recv: recv.replace('"membershipStatus":"MEMBER"', '\0').replace('"data":', '"membershipStatus":"MEMBER"\0"data":'),
  })],
  ['a value split by hidden bytes', recvEdit('"MEMBER"', '"MEM\0BER"')],
  ['extra revealed data', ({ recv }) => ({ recv: `${recv}"note":1\0` })],
]) {
  test(`rejects ${name}`, () => assert.equal(verify(edit), null));
}

test('rejects another host and malformed payloads', () => {
  const transcript = fixture('uber-one-transcript');
  assert.equal(verifyMembership({ server_name: 'example.com', transcript }, uberOne), null);
  for (const bad of [null, {}, payload(null), payload({ sent: 1, recv: [] })]) {
    assert.equal(verifyMembership(bad, uberOne), null);
  }
});

test('campaign mistakes are caught when it is loaded', () => {
  for (const [change, reason] of [
    [{ slug: 'Bad Slug' }, /slug/],
    [{ openUrl: 'https://example.com/' }, /openUrl/],
    [{ requiredFields: {} }, /requiredFields/],
    [{ requiredFields: { 'items.0.status': 'ok' } }, /array/],
    [{ requiredFields: { 'a.status': 'x', 'b.status': 'y' } }, /share a key/],
    [{ requiredFields: { a: 'x', 'a.b': 'y' } }, /cannot contain/],
  ]) assert.throws(() => validateCampaign({ ...uberOne, ...change }), reason);
});
