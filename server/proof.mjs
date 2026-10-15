export const UBER_HOST = 'www.ubereats.com';
export const HUB_TARGET = '/_p/api/getMembershipHubV1?localeCode=tw-en';

function oneValue(results, type, part, expected) {
  const matches = results.filter((item) => item?.type === type && item?.part === part && item?.value === expected);
  return matches.length === 1;
}

function oneJsonString(results, name, expected) {
  const matches = results.filter((item) => {
    if (item?.type !== 'RECV' || item?.part !== 'BODY' || typeof item.value !== 'string') return false;
    try {
      const parsed = JSON.parse(`{${item.value}}`);
      return Object.keys(parsed).length === 1 && parsed[name] === expected;
    } catch { return false; }
  });
  return matches.length === 1;
}

export function isUberOneWebhook(payload) {
  if (payload?.server_name !== UBER_HOST || !Array.isArray(payload.results)) return false;
  const results = payload.results;
  return oneValue(results, 'SENT', 'METHOD', 'POST')
    && oneValue(results, 'SENT', 'REQUEST_TARGET', HUB_TARGET)
    && oneValue(results, 'SENT', 'BODY', '"entryPoint":"SETTINGS"')
    && oneValue(results, 'RECV', 'STATUS_CODE', '200')
    && oneJsonString(results, 'membershipStatus', 'MEMBER')
    && oneJsonString(results, 'membershipBranding', 'UBER_ONE');
}
