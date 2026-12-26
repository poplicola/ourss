import type { CommunityReader, NeighborhoodSite } from './api';
import { communityOrigin } from './community';
import { decodeHtmlEntities } from '../utils/decodeHtml';

interface Candidate {
  title: string;
  url: string;
  feedUrl?: string | null;
  siteUrl?: string | null;
  description?: string | null;
  isSubscribed: boolean;
  subscribers?: CommunityReader[];
  subscriberCount?: number;
  citedBy?: Pick<CommunityReader, 'username' | 'displayName'>[];
  vouchedBy?: NeighborhoodSite['vouchedBy'];
}

export interface Publication {
  key: string;
  host: string;
  url: string;
  title: string;
  description: string;
  credit: string;
  isSubscribed: boolean;
}

export function pageUrl(text: string): URL | null {
  const value = text.replace(/^(site|url):/i, '').trim();
  if (/\s/.test(value)) return null;
  try {
    if (/^https?:\/\//i.test(value)) return new URL(value);
    if (/^(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(value)) return new URL('https://' + value);
  } catch { /* Incomplete input */ }
  return null;
}

export function feedKey(raw: string) {
  const url = pageUrl(raw);
  if (!url) return '';
  for (const key of [...url.searchParams.keys()]) {
    if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.host.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '') + url.search;
}

function attribution(item: Candidate) {
  const followed = Boolean(item.subscriberCount || item.subscribers?.length);
  const people = followed ? item.subscribers : item.citedBy;
  const names = people?.map(p => p.displayName || p.username) ?? item.vouchedBy?.map(v => v.feedTitle) ?? [];
  const count = followed ? item.subscriberCount ?? names.length : names.length;
  if (!names.length) return count ? `${count} follower${count === 1 ? '' : 's'}` : '';
  const label = followed ? 'Followed by ' : 'Linked by ';
  if (count <= 2 && count === names.length) return label + names.join(' and ');
  const shown = names.slice(0, 2);
  return label + shown.join(', ') + ' and ' + (count - shown.length) + ' more';
}

// A single pasted site can advertise multiple distinct feeds under the same title.
export function publications(items: Candidate[], followed = new Set<string>(), mergeAliases = true) {
  const byKey = new Map<string, Publication>();
  const aliases = new Map<string, Publication>();
  for (const item of items) {
    // Popular feeds use url directly. A null feedUrl on a citation is only a page.
    const url = item.feedUrl === undefined ? item.url : item.feedUrl;
    if (!url) continue;
    const key = feedKey(url);
    if (!key) continue;
    const host = (pageUrl(item.siteUrl || '') ?? pageUrl(url))!.hostname.replace(/^www\./, '');
    const title = decodeHtmlEntities(item.title || host).trim();
    const identity = host + '/' + title.toLowerCase().replace(/\s+/g, ' ');
    const prior = byKey.get(key) || (mergeAliases && aliases.get(identity));
    const description = decodeHtmlEntities(item.description || '').trim();
    const credit = attribution(item);
    const isSubscribed = item.isSubscribed || followed.has(key);
    if (prior) {
      prior.isSubscribed ||= isSubscribed;
      prior.description ||= description;
      prior.credit ||= credit;
      byKey.set(key, prior);
    } else {
      const row = { key, host, title, url, description, credit, isSubscribed };
      byKey.set(key, row);
      aliases.set(identity, row);
    }
  }
  return [...new Set(byKey.values())];
}

interface Day { day: number; keys: string[] }

export function dailyPicks(userId: string, community: Publication[], fallback: Publication[]) {
  const storageKey = `ourss:discover:${communityOrigin()}:${userId}`;
  const now = new Date();
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
  let history: Day[] = [];
  try {
    const saved: Day[] = JSON.parse(localStorage.getItem(storageKey) || '[]');
    history = saved.filter(d => d.day > day - 7 && d.day <= day && Array.isArray(d.keys)).slice(-7);
  } catch { /* Storage may be unavailable. */ }

  const today = history.find(d => d.day === day)?.keys ?? [];
  const lastSeen = new Map<string, number>();
  history.forEach((record, index) => record.keys.forEach(key => lastSeen.set(key, index)));
  const rank = (row: Publication) => {
    const position = today.indexOf(row.key);
    return position >= 0 ? position - 10 : (lastSeen.get(row.key) ?? -1);
  };
  const chosen: Publication[] = [];
  for (const group of [community, fallback]) {
    const pool = group.filter(row => !row.isSubscribed).sort((a, b) => rank(a) - rank(b));
    while (chosen.length < 3 && pool.length) {
      const distinct = pool.findIndex(row => !chosen.some(p => p.host === row.host));
      const index = today.includes(pool[0].key) || distinct < 0 ? 0 : distinct;
      chosen.push(pool.splice(index, 1)[0]);
    }
  }
  try {
    const days = history.filter(d => d.day !== day);
    days.push({ day, keys: chosen.map(row => row.key) });
    localStorage.setItem(storageKey, JSON.stringify(days.slice(-7)));
  } catch { /* Keep the mounted selection even without storage. */ }
  return chosen;
}
