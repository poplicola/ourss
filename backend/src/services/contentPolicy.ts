import { env } from '../config/env';

// Literal phrases avoid operator-supplied regular-expression execution. This is one
// prepublication control, not a replacement for active human moderation.
export function prohibitedContent(text: string, terms = env.CONTENT_FILTER_TERMS): boolean {
  const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const input = normalize(text);
  return terms.split(/[\n,]/).map(normalize).filter(Boolean).some(term => input.includes(term));
}
export const communityPolicy = {
  supportUrl: env.INSTANCE_SUPPORT_URL,
  privacyUrl: env.INSTANCE_PRIVACY_URL,
  rulesUrl: env.INSTANCE_RULES_URL,
  contactEmail: env.INSTANCE_CONTACT_EMAIL,
};
// Optional digest availability and generation are independent of community safety.
export const mobileSafetyConfigured = Boolean(communityPolicy.supportUrl && communityPolicy.privacyUrl && communityPolicy.rulesUrl && env.CONTENT_FILTER_TERMS.trim() && !['collab', 'announcements', 'mastodon'].some(flag => env.FEATURES.has(flag)));
