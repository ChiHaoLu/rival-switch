import { proofHandlers } from '../shared/proof-spec.mjs';

const PLACEHOLDER = 'const CAMPAIGN = null;';
const VERIFIER = '127.0.0.1:7047';

/** Fills the plugin template with everything it needs for one campaign. */
export function buildPlugin(template, campaign) {
  if (!template.includes(PLACEHOLDER)) throw new Error('TLSNotary plugin 版本不符。');
  const { competitor, site, openUrl, request, requiredHeaders, optionalHeaders, maxSentData, maxRecvData } = campaign;
  const settings = {
    competitor, site, openUrl, request, requiredHeaders, optionalHeaders, maxSentData, maxRecvData,
    handlers: proofHandlers(campaign),
    verifierUrl: `http://${VERIFIER}`,
    proxyUrl: `ws://${VERIFIER}/proxy?token=${request.host}`,
  };
  return template.replace(PLACEHOLDER, () => `const CAMPAIGN = ${JSON.stringify(settings)};`);
}
