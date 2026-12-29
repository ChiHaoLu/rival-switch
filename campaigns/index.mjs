import uberOne from './uber-one.mjs';
import { validateCampaign } from '../shared/proof-spec.mjs';

/** Add a competitor by writing its file next to uber-one.mjs and listing it here. */
export const campaigns = [uberOne].map(validateCampaign);

export function campaignBySlug(slug) {
  return campaigns.find((campaign) => campaign.slug === slug) ?? null;
}
