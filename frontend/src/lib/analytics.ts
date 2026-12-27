/**
 * Analytics utility for optional, community-operator-configured Umami web analytics.
 *
 * Strictly web-only: never loads inside native iOS/Android Capacitor builds so the
 * mobile apps remain completely tracker-free.
 *
 * Events tracked for retention/funnel analysis:
 * - login: User logs in
 * - register: User creates account
 * - feed_subscribe: User subscribes to a feed
 * - article_read: User opens article reader
 * - article_share: User shares an article
 * - article_like: User likes an article
 * - comment_create: User posts a comment
 */

import { communityApiUrl, isNativeApp } from './community';

declare global {
  interface Window {
    umami?: {
      track: (eventName: string, eventData?: Record<string, string | number>) => void;
    };
  }
}

let webAnalyticsInitialized = false;

/**
 * Dynamically inject the community operator's Umami script on web browsers when
 * enabled in Admin -> Integrations (exposed via /api/instance).
 */
export function initWebAnalytics(): void {
  if (webAnalyticsInitialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  if (isNativeApp()) return;
  webAnalyticsInitialized = true;

  void fetch(communityApiUrl('/api/instance'))
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      const cfg = data?.analytics;
      if (!cfg?.scriptUrl || !cfg?.websiteId) return;
      if (document.querySelector('script[data-ourss-analytics="umami"]')) return;

      const script = document.createElement('script');
      script.defer = true;
      script.src = String(cfg.scriptUrl);
      script.setAttribute('data-website-id', String(cfg.websiteId));
      script.setAttribute('data-ourss-analytics', 'umami');
      document.head.appendChild(script);
    })
    .catch(() => {
      // Analytics is strictly optional — never disrupt app boot.
    });
}

/**
 * Track an event in Umami analytics
 * @param eventName - Name of the event (e.g., 'login', 'feed_subscribe')
 * @param eventData - Optional data to include with the event
 */
export function trackEvent(eventName: string, eventData?: Record<string, string | number>): void {
  if (typeof window !== 'undefined' && window.umami) {
    window.umami.track(eventName, eventData);
  }
}
