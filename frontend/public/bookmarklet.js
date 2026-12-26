// ourss RSS Subscription Bookmarklet
// Opens your ourss instance with the discovered feed URL instead of exposing auth tokens to third-party pages.

(function () {
  'use strict';

  // Derive the ourss server origin from document.currentScript (cannot be spoofed by decoy tags)
  const currentScript = document.currentScript;
  let serverUrl = null;
  if (currentScript && currentScript.src) {
    try {
      const parsed = new URL(currentScript.src);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        serverUrl = parsed.origin;
      }
    } catch {
      // ignore invalid script URL
    }
  }

  if (!serverUrl) {
    alert('ourss: Unable to determine server URL. Please reinstall the bookmarklet.');
    return;
  }

  // Find RSS/Atom feeds on the page
  const feedLinks = Array.from(
    document.querySelectorAll('link[type="application/rss+xml"], link[type="application/atom+xml"]')
  );

  if (feedLinks.length === 0) {
    alert('ourss: No RSS feeds found on this page.');
    return;
  }

  const rawHref = feedLinks[0].href;
  let feedUrl;
  try {
    const parsedFeed = new URL(rawHref, window.location.href);
    if (parsedFeed.protocol !== 'https:' && parsedFeed.protocol !== 'http:') {
      alert('ourss: Unsupported feed URL scheme.');
      return;
    }
    feedUrl = parsedFeed.toString();
  } catch {
    alert('ourss: Invalid feed URL.');
    return;
  }

  // Hand off to the authenticated ourss origin; no Bearer token ever touches the third-party DOM.
  const target = serverUrl + '/?subscribe=' + encodeURIComponent(feedUrl);
  window.open(target, '_blank', 'noopener,noreferrer');
})();
