export type {
  CitedByEntry,
  CommunityReader,
  DiscoveryCandidate,
  FootnoteSource,
  FeedPreviewResult,
  DiscoveryResolution,
} from './discovery/types';

export {
  stripHtmlToText,
  computeCadenceLabel,
  getFeedCadenceMap,
} from './discovery/types';

export {
  resolvePlatformFeed,
  sniffSiteFeeds,
} from './discovery/platformResolvers';

export {
  extractCommunityFootnotes,
} from './discovery/footnotes';

export {
  previewFeed,
  resolveDiscovery,
} from './discovery/preview';
