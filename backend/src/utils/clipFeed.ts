/**
 * Synthetic feed URL prefix for one-off clipped web links that have no RSS/Atom feed.
 *
 * Keeping clipped links under a non-polled `clip://<domain>` feed row preserves
 * full compatibility with existing Article/Share/Comment queries and shipped
 * mobile apps without requiring a breaking schema migration.
 */
export const CLIP_FEED_PREFIX = 'clip://';

export function isClipFeedUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.toLowerCase().startsWith(CLIP_FEED_PREFIX);
}

export function clipFeedUrlForDomain(domain: string): string {
  const clean = domain.trim().toLowerCase().replace(/^www\./, '');
  return `${CLIP_FEED_PREFIX}${clean}`;
}

/** Prisma `where` clause fragment to exclude synthetic clipped-link feeds from RSS views. */
export const NOT_CLIP_FEED = {
  url: { not: { startsWith: CLIP_FEED_PREFIX } },
} as const;
