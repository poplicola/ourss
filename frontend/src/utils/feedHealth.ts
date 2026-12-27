import { formatAge } from './age';

export interface FeedHealthLike {
  fetchError?: string | null;
  failCount?: number | null;
  lastSuccessAt?: string | null;
  lastFetchedAt?: string | null;
}

export interface FeedHealthIssue {
  /** Short Field-Lab mono pill label, e.g. "404", "403", "STALE". */
  code: string;
  /** Plain-English summary for tooltips and the feed drawer. */
  summary: string;
  /** Raw backend error string for details. */
  detail: string;
  /** Formatted time since last successful fetch, if ever succeeded. */
  lastSuccessLabel: string | null;
}

/**
 * Only surface chronic feed failures in the sidebar (>= 3 consecutive failures)
 * so single transient timeouts never nag the reader.
 */
export const CHRONIC_FAIL_THRESHOLD = 3;

export function getFeedHealthIssue(
  feed: FeedHealthLike | null | undefined,
  options: { includeSingleFailure?: boolean } = {}
): FeedHealthIssue | null {
  if (!feed || !feed.fetchError) return null;
  const fails = feed.failCount ?? 0;
  if (!options.includeSingleFailure && fails < CHRONIC_FAIL_THRESHOLD) return null;

  const raw = feed.fetchError.trim();
  const lower = raw.toLowerCase();
  let code = 'ERR';
  let summary = raw;

  if (/\b404\b/.test(raw) || lower.includes('not found')) {
    code = '404';
    summary = 'Feed address returned 404 (not found)';
  } else if (/\b403\b/.test(raw) || lower.includes('forbidden')) {
    code = '403';
    summary = 'Site blocked feed fetches (403 Forbidden)';
  } else if (/\b410\b/.test(raw)) {
    code = '410';
    summary = 'Feed was permanently removed (410 Gone)';
  } else if (/\b(5\d\d)\b/.test(raw)) {
    const match = raw.match(/\b(5\d\d)\b/);
    code = match ? match[1] : '5XX';
    summary = `Source server error (${raw})`;
  } else if (lower.includes('timed out') || lower.includes('timeout')) {
    code = 'SLOW';
    summary = 'Feed timed out repeatedly';
  } else if (lower.includes('downgrade') || lower.includes('ssl') || lower.includes('tls') || lower.includes('cert')) {
    code = 'HTTPS';
    summary = `HTTPS problem (${raw})`;
  } else if (lower.includes('parse') || lower.includes('xml')) {
    code = 'XML';
    summary = 'Feed returned unreadable XML';
  } else if (lower.includes('enotfound') || lower.includes('dns')) {
    code = 'DNS';
    summary = 'Domain could not be resolved';
  }

  const lastSuccessLabel = feed.lastSuccessAt ? `Last updated ${formatAge(feed.lastSuccessAt)}` : null;

  return {
    code,
    summary,
    detail: raw,
    lastSuccessLabel,
  };
}
