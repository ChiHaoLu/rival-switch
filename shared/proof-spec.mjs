// Turns a campaign into the TLSNotary reveal rules the plugin sends and the
// JSON fragments the issuer expects back, so the two cannot drift apart.

const REVEAL = { kind: 'REVEAL' };

/**
 * Every JSON key on the way to a revealed field. Parent keys are revealed
 * without their contents; leaves are revealed together with their value.
 */
export function responseNodes(campaign) {
  const leaves = new Map(Object.entries(campaign.requiredFields));
  if (campaign.accountIdPath) leaves.set(campaign.accountIdPath, null);
  const nodes = new Map();
  for (const [path, equals] of leaves) {
    const keys = path.split('.');
    for (let depth = 1; depth < keys.length; depth++) {
      const parent = keys.slice(0, depth).join('.');
      nodes.set(parent, { path: parent, key: keys[depth - 1], leaf: false });
    }
    nodes.set(path, { path, key: keys.at(-1), leaf: true, equals });
  }
  return [...nodes.values()];
}

export function proofHandlers(campaign) {
  const json = (path, hideValue) => ({
    type: 'RECV', part: 'BODY', action: REVEAL,
    params: { type: 'json', path, ...(hideValue ? { hideValue: true } : {}) },
  });
  return [
    { type: 'SENT', part: 'START_LINE', action: REVEAL },
    ...(campaign.request.body ? [{ type: 'SENT', part: 'BODY', action: REVEAL }] : []),
    { type: 'RECV', part: 'START_LINE', action: REVEAL },
    ...responseNodes(campaign).map((node) => json(node.path, !node.leaf)),
  ];
}

export function validateCampaign(campaign) {
  const fail = (reason) => { throw new Error(`Campaign ${campaign.slug || '(no slug)'}: ${reason}`); };
  if (!/^[a-z0-9-]+$/.test(campaign.slug ?? '')) fail('slug must use lowercase letters, digits and hyphens.');
  for (const key of ['competitor', 'site', 'offerPrice', 'eligibility', 'openUrl', 'maxSentData', 'maxRecvData']) {
    if (!campaign[key]) fail(`${key} is missing.`);
  }
  const { method, host, target } = campaign.request ?? {};
  if (!method || !host || !target?.startsWith('/')) fail('request needs a method, host and target.');
  if (new URL(campaign.openUrl).host !== host) fail('openUrl must be on the request host.');
  if (!Object.keys(campaign.requiredFields ?? {}).length) fail('requiredFields is empty.');
  const nodes = responseNodes(campaign);
  if (nodes.some((node) => !node.key || /^\d+$/.test(node.key))) fail('array positions are not supported in paths.');
  // The issuer recognises fragments by key name, so each name must be unique.
  if (new Set(nodes.map((node) => node.key)).size !== nodes.length) fail('two revealed paths share a key name.');
  const leaves = [...Object.keys(campaign.requiredFields), campaign.accountIdPath].filter(Boolean);
  if (leaves.some((leaf) => leaves.some((other) => other.startsWith(`${leaf}.`)))) fail('a field cannot contain another field.');
  return campaign;
}
