const HUB = 'data.body.membershipHubViewData.membershipHubViewResponse';

export default {
  slug: 'imfoodie-uber-one-switch-v1',
  competitor: 'Uber One',
  site: 'Uber Eats',
  offerPrice: '0.1',
  eligibility: 'Uber One 會員適用，包含試用會員',
  openUrl: 'https://www.ubereats.com/',
  request: {
    method: 'POST',
    host: 'www.ubereats.com',
    target: '/_p/api/getMembershipHubV1?localeCode=tw-en',
    body: '{"legacyGetSubsManageViewRequestData":{"entryPoint":"SETTINGS"}}',
  },
  // Copied from the member's own live request. Their values are never revealed.
  requiredHeaders: ['cookie', 'x-csrf-token'],
  optionalHeaders: [
    'accept',
    'accept-language',
    'content-type',
    'referer',
    'x-uber-ciid',
    'x-uber-client-gitref',
    'x-uber-device-location-latitude',
    'x-uber-device-location-longitude',
    'x-uber-request-id',
    'x-uber-session-id',
    'x-uber-target-location-latitude',
    'x-uber-target-location-longitude',
  ],
  maxSentData: 8192,
  maxRecvData: 131072,
  // Every field must be revealed with exactly this value.
  requiredFields: {
    [`${HUB}.membershipAnalyticsMeta.membershipStatus`]: 'MEMBER',
    [`${HUB}.membershipAnalyticsMeta.membershipBranding`]: 'UBER_ONE',
  },
  // Path of a stable account ID in the same response. While it is null, one
  // Uber account can still claim again from another wallet. Run
  // `npm run find:account-id` to look for a usable field (see TLSNOTARY.md).
  accountIdPath: null,
};
