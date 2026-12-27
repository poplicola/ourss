import { safeFetch } from '../../utils/safeFetch';
import { getSetting } from '../settingsService';
import { findDirectoryEntryByDomain } from '../../data/indieDirectory';
import {
  DiscoveryCandidate,
  USER_AGENT,
  makeBaseCandidate,
  normalizeFeedUrlKey,
  normalizeUrlWithScheme,
  prettifyDomainTitle,
  stripHtmlToText,
} from './types';

/**
 * Resolve platform-specific prefixes (youtube, mastodon, bluesky, podcast, reddit,
 * substack, github, arxiv, news, web) into native RSS/Atom feed candidates.
 * Every outbound HTTP call goes strictly through safeFetch.
 */
export async function resolvePlatformFeed(
  prefix: string,
  rawValue: string
): Promise<DiscoveryCandidate[]> {
  const key = prefix.trim().toLowerCase();
  const value = rawValue.trim();
  if (!value) return [];

  switch (key) {
    case 'youtube': {
      // Handle full URLs, channel IDs (UC...), or @handles
      let cleaned = value;
      const channelUrlMatch = /youtube\.com\/channel\/(UC[\w-]{10,})/i.exec(cleaned);
      if (channelUrlMatch) cleaned = channelUrlMatch[1];
      const handleUrlMatch = /youtube\.com\/(@[\w.-]+)/i.exec(cleaned);
      if (handleUrlMatch) cleaned = handleUrlMatch[1];

      if (/^UC[\w-]{16,}$/.test(cleaned)) {
        const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(cleaned)}`;
        return [
          makeBaseCandidate({
            id: `youtube:${cleaned}`,
            title: `YouTube channel (${cleaned})`,
            url: feedUrl,
            feedUrl,
            siteUrl: `https://www.youtube.com/channel/${encodeURIComponent(cleaned)}`,
            description: 'Native YouTube Atom video feed',
            imageUrl: null,
            source: 'platform',
            platform: 'youtube',
            cadenceLabel: null,
            lastPostAt: null,
            verified: true,
          }),
        ];
      }

      const handle = cleaned.startsWith('@') ? cleaned : `@${cleaned}`;
      const channelPageUrl = `https://www.youtube.com/${encodeURIComponent(handle).replace(/^%40/, '@')}`;
      try {
        const res = await safeFetch(channelPageUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'text/html' },
          timeoutMs: 8000,
          maxBytes: 2 * 1024 * 1024,
        });
        if (res.ok) {
          const html = await res.text();
          const rssMatch = /https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[\w-]+)/i.exec(html);
          const idMatch =
            rssMatch ||
            /"channelId"\s*:\s*"(UC[\w-]+)"/i.exec(html) ||
            /"externalId"\s*:\s*"(UC[\w-]+)"/i.exec(html) ||
            /\/channel\/(UC[\w-]{16,})/i.exec(html);

          const titleMatch =
            /<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i.exec(html) ||
            /<title>([^<]+)<\/title>/i.exec(html);
          const resolvedTitle = (titleMatch?.[1] || handle).replace(/\s*-\s*YouTube\s*$/i, '').trim();

          if (idMatch?.[1]) {
            const channelId = idMatch[1];
            const feedUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
            return [
              makeBaseCandidate({
                id: `youtube:${channelId}`,
                title: resolvedTitle || handle,
                url: feedUrl,
                feedUrl,
                siteUrl: channelPageUrl,
                description: `YouTube videos feed for ${handle}`,
                imageUrl: null,
                source: 'platform',
                platform: 'youtube',
                cadenceLabel: null,
                lastPostAt: null,
                verified: true,
              }),
            ];
          }
        }
      } catch {
        // Offline or network-blocked — return graceful hint candidate below
      }

      return [
        makeBaseCandidate({
          id: `youtube:${handle}`,
          title: `YouTube: ${handle}`,
          url: channelPageUrl,
          feedUrl: null,
          siteUrl: channelPageUrl,
          description: 'Could not look up channel ID right now. Paste a UC… channel ID (youtube:UC…) or retry when online.',
          imageUrl: null,
          source: 'platform',
          platform: 'youtube',
          cadenceLabel: null,
          lastPostAt: null,
          note: 'Channel ID lookup requires reaching youtube.com, or pass youtube:UC<channelId> directly.',
          verified: false,
        }),
      ];
    }

    case 'mastodon': {
      let cleaned = value.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
      let user = '';
      let host = '';

      if (cleaned.includes('/@')) {
        const [h, rest] = cleaned.split('/@');
        host = h.trim().toLowerCase();
        user = rest.split('/')[0].replace(/\.rss$/i, '').trim();
      } else {
        const stripped = cleaned.replace(/^@/, '');
        const parts = stripped.split('@');
        if (parts.length === 2) {
          user = parts[0].trim();
          host = parts[1].trim().toLowerCase();
        }
      }

      if (!user || !host || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) || !/^[a-z0-9_.-]+$/i.test(user)) {
        return [];
      }

      const feedUrl = `https://${host}/@${user}.rss`;
      const siteUrl = `https://${host}/@${user}`;
      return [
        makeBaseCandidate({
          id: `mastodon:${user}@${host}`,
          title: `@${user}@${host}`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Native Mastodon RSS feed for @${user} on ${host}`,
          imageUrl: null,
          source: 'platform',
          platform: 'mastodon',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'bluesky': {
      let handle = value
        .replace(/^https?:\/\/bsky\.app\/profile\//i, '')
        .replace(/^@/, '')
        .replace(/\/.*$/, '')
        .trim()
        .toLowerCase();
      if (!handle) return [];
      if (!handle.includes('.') && !handle.startsWith('did:')) {
        handle = `${handle}.bsky.social`;
      }
      const feedUrl = `https://bsky.app/profile/${encodeURIComponent(handle)}/rss`;
      const siteUrl = `https://bsky.app/profile/${encodeURIComponent(handle)}`;
      return [
        makeBaseCandidate({
          id: `bluesky:${handle}`,
          title: `@${handle} on Bluesky`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Native Bluesky RSS feed for @${handle}`,
          imageUrl: null,
          source: 'platform',
          platform: 'bluesky',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'reddit': {
      const sub = value
        .replace(/^https?:\/\/(?:www\.|old\.)?reddit\.com\/r\//i, '')
        .replace(/^\/?r\//i, '')
        .replace(/\/.*$/, '')
        .replace(/[^a-zA-Z0-9_]/g, '');
      if (!sub) return [];
      const feedUrl = `https://www.reddit.com/r/${sub}/.rss`;
      const siteUrl = `https://www.reddit.com/r/${sub}/`;
      return [
        makeBaseCandidate({
          id: `reddit:${sub.toLowerCase()}`,
          title: `r/${sub}`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Reddit RSS feed for r/${sub}`,
          imageUrl: null,
          source: 'platform',
          platform: 'reddit',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'substack': {
      const slug = value
        .replace(/^https?:\/\//i, '')
        .replace(/\.substack\.com.*$/i, '')
        .replace(/^@/, '')
        .replace(/[^a-zA-Z0-9-]/g, '')
        .toLowerCase();
      if (!slug) return [];
      const feedUrl = `https://${slug}.substack.com/feed`;
      const siteUrl = `https://${slug}.substack.com/`;
      return [
        makeBaseCandidate({
          id: `substack:${slug}`,
          title: `${slug} (Substack)`,
          url: feedUrl,
          feedUrl,
          siteUrl,
          description: `Substack RSS newsletter feed for ${slug}.substack.com`,
          imageUrl: null,
          source: 'platform',
          platform: 'substack',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'github': {
      const cleaned = value
        .replace(/^https?:\/\/github\.com\//i, '')
        .replace(/^\/+|\/+$/g, '');
      const parts = cleaned.split('/').filter(Boolean);
      if (parts.length === 0) return [];

      if (parts.length === 1) {
        const owner = parts[0].replace(/[^a-zA-Z0-9-]/g, '');
        if (!owner) return [];
        const feedUrl = `https://github.com/${owner}.atom`;
        return [
          makeBaseCandidate({
            id: `github:${owner}`,
            title: `${owner} on GitHub`,
            url: feedUrl,
            feedUrl,
            siteUrl: `https://github.com/${owner}`,
            description: `Public GitHub activity Atom feed for ${owner}`,
            imageUrl: null,
            source: 'platform',
            platform: 'github',
            cadenceLabel: null,
            lastPostAt: null,
            verified: true,
          }),
        ];
      }

      const owner = parts[0].replace(/[^a-zA-Z0-9-]/g, '');
      const repo = parts[1].replace(/[^a-zA-Z0-9_.-]/g, '');
      if (!owner || !repo) return [];

      const releasesUrl = `https://github.com/${owner}/${repo}/releases.atom`;
      const commitsUrl = `https://github.com/${owner}/${repo}/commits.atom`;
      return [
        makeBaseCandidate({
          id: `github:${owner}/${repo}:releases`,
          title: `${owner}/${repo} — Releases`,
          url: releasesUrl,
          feedUrl: releasesUrl,
          siteUrl: `https://github.com/${owner}/${repo}/releases`,
          description: `GitHub Releases Atom feed for ${owner}/${repo}`,
          imageUrl: null,
          source: 'platform',
          platform: 'github',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
        makeBaseCandidate({
          id: `github:${owner}/${repo}:commits`,
          title: `${owner}/${repo} — Commits`,
          url: commitsUrl,
          feedUrl: commitsUrl,
          siteUrl: `https://github.com/${owner}/${repo}/commits`,
          description: `GitHub Commits Atom feed for ${owner}/${repo}`,
          imageUrl: null,
          source: 'platform',
          platform: 'github',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'arxiv': {
      const encoded = encodeURIComponent(value);
      const feedUrl = `https://export.arxiv.org/api/query?search_query=all:${encoded}&sortBy=submittedDate&sortOrder=descending&max_results=20`;
      return [
        makeBaseCandidate({
          id: `arxiv:${value.toLowerCase()}`,
          title: `arXiv papers: ${value}`,
          url: feedUrl,
          feedUrl,
          siteUrl: `https://arxiv.org/search/?query=${encoded}&searchtype=all`,
          description: `Live arXiv Atom search feed for “${value}” sorted by newest submissions`,
          imageUrl: null,
          source: 'platform',
          platform: 'arxiv',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'news': {
      const encoded = encodeURIComponent(value);
      const feedUrl = `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`;
      return [
        makeBaseCandidate({
          id: `news:${value.toLowerCase()}`,
          title: `News watch: ${value}`,
          url: feedUrl,
          feedUrl,
          siteUrl: `https://news.google.com/search?q=${encoded}`,
          description: `Google News RSS topic watch for “${value}”`,
          imageUrl: null,
          source: 'platform',
          platform: 'news',
          cadenceLabel: null,
          lastPostAt: null,
          verified: true,
        }),
      ];
    }

    case 'podcast': {
      const encoded = encodeURIComponent(value);
      const apiUrl = `https://itunes.apple.com/search?media=podcast&limit=8&term=${encoded}`;
      try {
        const res = await safeFetch(apiUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          timeoutMs: 8000,
          maxBytes: 1024 * 1024,
        });
        if (res.ok) {
          const data = JSON.parse(await res.text()) as {
            results?: Array<{
              collectionId?: number;
              collectionName?: string;
              trackName?: string;
              artistName?: string;
              feedUrl?: string;
              collectionViewUrl?: string;
              artworkUrl600?: string;
              artworkUrl100?: string;
              primaryGenreName?: string;
            }>;
          };
          const items = (data.results || []).filter(r => Boolean(r.feedUrl));
          return items.map(item =>
            makeBaseCandidate({
              id: `podcast:${item.collectionId || item.feedUrl}`,
              title: item.collectionName || item.trackName || value,
              url: item.feedUrl!,
              feedUrl: item.feedUrl!,
              siteUrl: item.collectionViewUrl || null,
              description: [item.artistName ? `Podcast by ${item.artistName}` : 'Podcast', item.primaryGenreName]
                .filter(Boolean)
                .join(' · '),
              imageUrl: item.artworkUrl600 || item.artworkUrl100 || null,
              source: 'platform',
              platform: 'podcast',
              topics: item.primaryGenreName ? [item.primaryGenreName.toLowerCase()] : ['podcast'],
              cadenceLabel: null,
              lastPostAt: null,
              verified: true,
            })
          );
        }
      } catch {
        // Offline or rate-limited: fail gracefully without 500
      }
      return [];
    }

    case 'web': {
      const encoded = encodeURIComponent(value);
      const searxBase =
        process.env.SEARXNG_URL?.trim() ||
        (await getSetting('searxng_url'))?.trim() ||
        (await getSetting('SEARXNG_URL'))?.trim() ||
        '';

      const results: DiscoveryCandidate[] = [];
      if (searxBase && /^https?:\/\//i.test(searxBase)) {
        const cleanBase = searxBase.replace(/\/+$/, '');
        const feedUrl = `${cleanBase}/search?q=${encoded}&format=rss`;
        results.push(
          makeBaseCandidate({
            id: `web:searxng:${value.toLowerCase()}`,
            title: `Web search watch: ${value}`,
            url: feedUrl,
            feedUrl,
            siteUrl: `${cleanBase}/search?q=${encoded}`,
            description: `Self-hosted SearXNG RSS watch for “${value}”`,
            imageUrl: null,
            source: 'web',
            platform: 'web',
            cadenceLabel: null,
            lastPostAt: null,
            verified: true,
          })
        );
      }

      const newsUrl = `https://news.google.com/rss/search?q=${encoded}&hl=en-US&gl=US&ceid=US:en`;
      const arxivUrl = `https://export.arxiv.org/api/query?search_query=all:${encoded}&sortBy=submittedDate&sortOrder=descending&max_results=20`;
      const hintNote = searxBase
        ? null
        : 'Using open RSS watches (Google News + arXiv). Admins can set SEARXNG_URL in Settings to enable self-hosted full-web RSS watches.';

      results.push(
        makeBaseCandidate({
          id: `web:news:${value.toLowerCase()}`,
          title: `News watch: ${value}`,
          url: newsUrl,
          feedUrl: newsUrl,
          siteUrl: `https://news.google.com/search?q=${encoded}`,
          description: `Open-web news RSS feed for “${value}”`,
          imageUrl: null,
          source: 'web',
          platform: 'news',
          cadenceLabel: null,
          lastPostAt: null,
          note: hintNote,
          verified: true,
        }),
        makeBaseCandidate({
          id: `web:arxiv:${value.toLowerCase()}`,
          title: `arXiv research watch: ${value}`,
          url: arxivUrl,
          feedUrl: arxivUrl,
          siteUrl: `https://arxiv.org/search/?query=${encoded}&searchtype=all`,
          description: `Open-web arXiv Atom feed for “${value}”`,
          imageUrl: null,
          source: 'web',
          platform: 'arxiv',
          cadenceLabel: null,
          lastPostAt: null,
          note: hintNote,
          verified: true,
        })
      );

      return results;
    }

    default:
      return [];
  }
}

/**
 * Fetch a site's HTML via safeFetch, extract <link rel="alternate"> RSS/Atom/JSON Feed URLs,
 * and probe common feed paths if none are declared in HTML.
 */
export async function sniffSiteFeeds(rawDomainOrUrl: string): Promise<DiscoveryCandidate[]> {
  const normalized = normalizeUrlWithScheme(rawDomainOrUrl);
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalized);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return [];
  } catch {
    return [];
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/^www\./, '');
  const directoryMatch = findDirectoryEntryByDomain(normalized);
  const discovered: DiscoveryCandidate[] = [];
  const seenFeedKeys = new Set<string>();

  const addDiscovered = (feedUrl: string, title?: string, description?: string | null) => {
    const key = normalizeFeedUrlKey(feedUrl);
    if (!key || seenFeedKeys.has(key)) return;
    seenFeedKeys.add(key);
    discovered.push(
      makeBaseCandidate({
        id: `site:${key}`,
        title: title || directoryMatch?.title || prettifyDomainTitle(host),
        url: feedUrl,
        feedUrl,
        siteUrl: `${parsedUrl.protocol}//${parsedUrl.host}`,
        description: description ?? directoryMatch?.description ?? `Feed discovered on ${host}`,
        imageUrl: null,
        source: 'site',
        topics: directoryMatch?.topics,
        cadenceLabel: directoryMatch?.cadenceLabel ?? null,
        lastPostAt: null,
        verified: true,
      })
    );
  };

  let pageTitle: string | undefined;
  let pageDesc: string | null = null;

  try {
    const response = await safeFetch(parsedUrl.toString(), {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html, application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, */*;q=0.8',
      },
      timeoutMs: 8000,
      maxBytes: 1.5 * 1024 * 1024,
    });

    if (response.ok) {
      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      const body = await response.text();

      // If the URL itself is already an RSS/Atom/JSON feed, return it directly
      if (
        contentType.includes('rss') ||
        contentType.includes('atom') ||
        contentType.includes('feed+json') ||
        contentType.includes('xml') ||
        /^\s*(?:<\?xml\b|<rss\b|<feed\b|<rdf:RDF\b)/i.test(body.slice(0, 500))
      ) {
        const xmlTitle = /<title[^>]*>(?:<!\[CDATA\[)?([^<\]]+)(?:\]\]>)?<\/title>/i.exec(body.slice(0, 4000))?.[1]?.trim();
        addDiscovered(parsedUrl.toString(), xmlTitle || directoryMatch?.title || prettifyDomainTitle(host));
        return discovered;
      }

      // Extract page title and meta description
      pageTitle = /<title[^>]*>([^<]{1,300})<\/title>/i.exec(body)?.[1]?.replace(/\s+/g, ' ').trim();
      const metaDesc =
        /<meta\b[^>]{1,500}\bname=["']description["'][^>]{0,500}\bcontent=["']([^"']{1,400})["']/i.exec(body)?.[1] ||
        /<meta\b[^>]{1,500}\bcontent=["']([^"']{1,400})["'][^>]{0,500}\bname=["']description["']/i.exec(body)?.[1];
      if (metaDesc) pageDesc = stripHtmlToText(metaDesc);

      // Bounded linear-time <link> tag scan (no ReDoS)
      const tagRegex = /<link\b[^>]{1,2048}>/gi;
      let match: RegExpExecArray | null;
      while ((match = tagRegex.exec(body)) !== null && discovered.length < 8) {
        const tag = match[0];
        const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
        const relVal = (relMatch?.[1] || relMatch?.[2] || '').toLowerCase();
        if (!relVal.split(/\s+/).includes('alternate')) continue;

        const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
        const typeVal = (typeMatch?.[1] || typeMatch?.[2] || '').toLowerCase().trim();
        if (
          typeVal !== 'application/rss+xml' &&
          typeVal !== 'application/atom+xml' &&
          typeVal !== 'application/feed+json'
        ) {
          continue;
        }

        const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
        const rawHref = hrefMatch?.[1] || hrefMatch?.[2];
        if (!rawHref) continue;

        const titleMatch = /\btitle\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
        const linkTitle = (titleMatch?.[1] || titleMatch?.[2] || '').trim();

        try {
          const resolved = new URL(rawHref, parsedUrl);
          if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
          const displayTitle =
            linkTitle && !/^(?:rss|atom|feed|rss feed|atom feed|json feed)$/i.test(linkTitle)
              ? linkTitle
              : pageTitle || directoryMatch?.title || prettifyDomainTitle(host);
          addDiscovered(resolved.toString(), displayTitle, pageDesc);
        } catch {
          continue;
        }
      }
    }
  } catch {
    // HTML fetch failed; try probes or directory fallback
  }

  // Probe common feed paths if HTML had no <link rel="alternate"> tags
  if (discovered.length === 0) {
    const origin = `${parsedUrl.protocol}//${parsedUrl.host}`;
    const probePaths = ['/feed', '/rss.xml', '/atom.xml', '/index.xml', '/feed.xml'];
    const checks = await Promise.allSettled(
      probePaths.map(async probePath => {
        const candidateUrl = `${origin}${probePath}`;
        const res = await safeFetch(candidateUrl, {
          method: 'HEAD',
          headers: { 'User-Agent': USER_AGENT },
          timeoutMs: 4000,
        });
        if (!res.ok) return null;
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('xml') || ct.includes('rss') || ct.includes('atom') || ct.includes('feed+json')) {
          return candidateUrl;
        }
        return null;
      })
    );
    for (const check of checks) {
      if (check.status === 'fulfilled' && check.value) {
        addDiscovered(check.value, pageTitle || directoryMatch?.title || prettifyDomainTitle(host), pageDesc);
      }
    }
  }

  // Offline / known-indie fallback from curated directory
  if (discovered.length === 0 && directoryMatch) {
    addDiscovered(directoryMatch.url, directoryMatch.title, directoryMatch.description);
  }

  return discovered;
}
