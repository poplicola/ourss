import { Share } from '@capacitor/share';
import { isNativeApp, normalizeCommunityOrigin } from './community';

export interface NativeLink {
  origin: string;
  path: string;
}

/** Untrusted links can request only reading or joining, never settings/actions/auth tokens. */
export function parseNativeLink(input: string): NativeLink {
  if (input.length > 4096 || /[\\#\x00-\x1f]/.test(input) || input !== input.trim()) {
    throw new Error('This ourss link is not valid.');
  }
  const url = new URL(input);
  if (url.username || url.password || url.hash) throw new Error('This ourss link is not supported.');

  let origin: string;
  let rawPath: string;
  if (url.protocol === 'https:') {
    // Preserve dot segments for validation before URL normalization can erase them.
    const match = /^https:\/\/([^/?@]+)(\/.*)$/i.exec(input);
    if (!match) throw new Error('This ourss link is not valid.');
    origin = normalizeCommunityOrigin(url.origin);
    rawPath = match[2];
  } else {
    if (url.protocol !== 'ourss:' || url.hostname !== 'open' || url.port ||
        (url.pathname !== '' && url.pathname !== '/')) {
      throw new Error('This ourss link is not supported.');
    }
    if ([...url.searchParams.keys()].some(key => !['community', 'path'].includes(key)) ||
        url.searchParams.getAll('community').length !== 1 || url.searchParams.getAll('path').length > 1) {
      throw new Error('This ourss link contains unsupported parameters.');
    }
    origin = normalizeCommunityOrigin(url.searchParams.get('community') || '');
    rawPath = url.searchParams.get('path') || '/read';
  }
  // Only exact relative routes: no fragments, traversal, credentials, or nested URLs.
  if (!rawPath.startsWith('/') || rawPath.startsWith('//') || rawPath.includes('\\') || rawPath.includes('#')) {
    throw new Error('This ourss link contains an unsafe destination.');
  }
  const target = new URL(rawPath, origin);
  if (target.origin !== origin || target.pathname !== rawPath.split('?')[0]) {
    throw new Error('This ourss link contains an unsafe destination.');
  }
  const publicRoute = /^\/(?:article|post|s)\/[A-Za-z0-9_-]{1,128}$/.test(target.pathname) ||
    /^\/u\/[A-Za-z0-9_-]{1,64}$/.test(target.pathname);
  if (publicRoute || target.pathname === '/read') {
    if (target.search) throw new Error('Reading links cannot contain additional parameters.');
  } else if (target.pathname === '/register') {
    const invite = target.searchParams.get('invite');
    if ([...target.searchParams.keys()].some(key => key !== 'invite') ||
        target.searchParams.getAll('invite').length > 1 ||
        (invite !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(invite))) {
      throw new Error('This invitation is not valid.');
    }
  } else {
    throw new Error('This ourss link does not point to a supported reading or invitation page.');
  }
  return { origin, path: target.pathname + target.search };
}

export function makeNativeLink(origin: string, path = '/read'): string {
  const url = new URL('ourss://open');
  url.searchParams.set('community', normalizeCommunityOrigin(origin));
  url.searchParams.set('path', path);
  parseNativeLink(url.href);
  return url.href;
}

/** Copies a public HTTP(S) URL straight to the clipboard without triggering the OS share sheet. */
export async function copyLink(rawUrl: string): Promise<void> {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Only public web links can be copied.');
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url.href);
      return;
    } catch {
      // Fall through to execCommand fallback (e.g. Safari permission or non-secure dev context)
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = url.href;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error('Clipboard copy failed.');
  }
}

/** Shares only the original publisher URL/title, never community notes or credentials. */
export async function shareArticle(article: { title: string; url: string }): Promise<'shared' | 'copied'> {
  const url = new URL(article.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Only public web links can be shared.');
  }
  if (isNativeApp()) {
    await Share.share({ title: article.title, url: url.href, dialogTitle: 'Share article link' });
    return 'shared';
  }
  if (navigator.share) {
    await navigator.share({ title: article.title, url: url.href });
    return 'shared';
  }
  await navigator.clipboard.writeText(url.href);
  return 'copied';
}
