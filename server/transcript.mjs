import { responseNodes } from '../shared/proof-spec.mjs';

// The verifier zeroes every byte the prover kept hidden.
const HIDDEN = /\0+/;

function visibleFragments(text) {
  const fragments = [];
  let position = 0;
  for (const part of text.split(/(\0+)/)) {
    if (part && !HIDDEN.test(part)) fragments.push({ text: part, position });
    position += part.length;
  }
  return fragments;
}

function parseField(text) {
  try {
    const entries = Object.entries(JSON.parse(`{${text}}`));
    return entries.length === 1 ? entries[0] : null;
  } catch {
    return null;
  }
}

/**
 * Checks a verifier webhook against a campaign using only the authenticated
 * transcript bytes. `results` and `config` in the payload carry labels chosen by
 * the prover, so they are ignored.
 *
 * A fragment such as `"membershipStatus":"MEMBER"` cannot come from inside a JSON
 * string, where its quotes would be escaped. Hidden bytes stay unknown, though:
 * parent keys prove the order they appear in, not that each object is still open.
 *
 * @returns {{ accountId: string | null } | null} null when the proof does not match.
 */
export function verifyMembership(payload, campaign) {
  const { method, host, target, body } = campaign.request;
  const { sent, recv } = payload?.transcript ?? {};
  if (payload?.server_name !== host || typeof sent !== 'string' || typeof recv !== 'string') return null;

  // Both start lines are read at offset zero, so they belong to the first exchange.
  if (!/^[\r\0]/.test(sent.slice(`${method} ${target} HTTP/1.1`.length))
    || !sent.startsWith(`${method} ${target} HTTP/1.1`)) return null;
  if (body && !sent.endsWith(body)) return null;
  if (!/^HTTP\/1\.1 200[ \r\0]/.test(recv)) return null;

  const [statusLine, ...fragments] = visibleFragments(recv);
  if (/["{}]/.test(statusLine.text)) return null;
  const nodes = responseNodes(campaign);
  if (fragments.length !== nodes.length) return null;

  const positions = new Map();
  let accountId = null;
  for (const node of nodes) {
    const keyText = JSON.stringify(node.key);
    const matches = fragments.filter(({ text }) => text.startsWith(keyText));
    if (matches.length !== 1) return null;
    const [{ text, position }] = matches;
    if (node.leaf) {
      const field = parseField(text);
      if (!field || field[0] !== node.key) return null;
      if (node.path === campaign.accountIdPath) {
        if (typeof field[1] !== 'string' || field[1].length < 8) return null;
        accountId = field[1];
      } else if (field[1] !== node.equals) return null;
    } else if (!/^\s*:\s*$/.test(text.slice(keyText.length))) return null;
    const parent = node.path.slice(0, -node.key.length - 1);
    if (parent && positions.get(parent) >= position) return null;
    positions.set(node.path, position);
  }
  return { accountId };
}
