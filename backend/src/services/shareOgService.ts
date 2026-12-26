/**
 * Share OG HTML & Universal Links / App Links helpers (Track 1 owned).
 */

import { prisma } from '../config/database';
import { env } from '../config/env';
import { getDeepLinkConfig } from './settingsService';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function previewText(value?: string | null, limit = 280): string {
  const text = value?.replace(/\s+/g, ' ').trim() || '';
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  const prefix = chars.slice(0, limit - 1).join('');
  const boundary = prefix.lastIndexOf(' ');
  return (boundary > limit * 0.75 ? prefix.slice(0, boundary) : prefix.trimEnd()) + '…';
}

export async function renderShareOgHtml(
  indexHtml: string,
  shareId: string,
  fallbackBaseUrl: string
): Promise<{ html: string; cacheNoStore: boolean }> {
  const [share, instance, deepLinks] = await Promise.all([
    prisma.share.findUnique({
      where: { id: shareId },
      include: {
        user: { select: { username: true, displayName: true, suspended: true } },
        article: {
          select: {
            id: true,
            title: true,
            excerpt: true,
            imageUrl: true,
            feed: { select: { title: true } },
          },
        },
      },
    }),
    prisma.instance.findFirst({ select: { name: true } }),
    getDeepLinkConfig(),
  ]);

  const instanceName = previewText(instance?.name, 80) || previewText(env.INSTANCE_NAME, 80) || 'ourss';
  const baseUrl = (env.BASE_URL || fallbackBaseUrl).replace(/\/+$/, '');
  const pageUrl = `${baseUrl}/s/${encodeURIComponent(shareId)}`;

  let pageTitle = `Shared on ${instanceName}`;
  let description = `Sign in to read and discuss on ${instanceName}.`;
  let imageUrl: string | null = null;
  let cacheNoStore = true;

  if (share && share.isPublic && !share.user.suspended) {
    cacheNoStore = false;
    const sharer = previewText(share.user.displayName, 64) || share.user.username;
    const source = previewText(share.article.feed.title, 100);
    const headline = previewText(share.article.title, 150) || source || 'Shared article';
    pageTitle = `${headline} — ${sharer} on ${instanceName}`;
    description = previewText(share.note) || previewText(share.article.excerpt) ||
      `Shared by ${sharer}${source && source !== headline ? ' from ' + source : ''}. Join the conversation on ${instanceName}.`;
    if (share.article.imageUrl && /^https?:\/\//i.test(share.article.imageUrl)) {
      imageUrl = share.article.imageUrl;
    }
  }

  const appArgument = share && share.isPublic && !share.user.suspended
    ? `${baseUrl}/article/${encodeURIComponent(share.article.id)}`
    : pageUrl;

  const ogTags = [
    `<meta name="description" content="${escapeHtmlAttr(description)}" />`,
    `<meta property="og:type" content="article" />`,
    `<meta property="og:site_name" content="${escapeHtmlAttr(instanceName)}" />`,
    `<meta property="og:title" content="${escapeHtmlAttr(pageTitle)}" />`,
    `<meta property="og:description" content="${escapeHtmlAttr(description)}" />`,
    `<meta property="og:url" content="${escapeHtmlAttr(pageUrl)}" />`,
    ...(imageUrl ? [`<meta property="og:image" content="${escapeHtmlAttr(imageUrl)}" />`] : []),
    `<meta name="twitter:card" content="${imageUrl ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${escapeHtmlAttr(pageTitle)}" />`,
    `<meta name="twitter:description" content="${escapeHtmlAttr(description)}" />`,
    ...(imageUrl ? [`<meta name="twitter:image" content="${escapeHtmlAttr(imageUrl)}" />`] : []),
    ...(deepLinks.iosAppStoreId
      ? [
          `<meta name="apple-itunes-app" content="app-id=${escapeHtmlAttr(deepLinks.iosAppStoreId)}, app-argument=${escapeHtmlAttr(appArgument)}" />`,
        ]
      : []),
  ].join('\n    ');

  const html = indexHtml
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtmlText(pageTitle)}</title>`)
    .replace(/<\/head>/i, () => `    ${ogTags}\n  </head>`);

  return { html, cacheNoStore };
}

export async function buildAppleAppSiteAssociation(): Promise<Record<string, unknown> | null> {
  const cfg = await getDeepLinkConfig();
  if (!cfg.iosTeamId) return null;
  const appID = `${cfg.iosTeamId}.${cfg.iosBundleId}`;
  return {
    applinks: {
      apps: [],
      details: [
        {
          appIDs: [appID],
          components: [
            { '/': '/s/*', comment: 'Shared article permalinks' },
            { '/': '/article/*', comment: 'Direct article reader links' },
            { '/': '/post/*', comment: 'Collaborative posts' },
            { '/': '/u/*', comment: 'Public member share pages' },
            { '/': '/register', comment: 'Invitation registration' },
          ],
        },
      ],
    },
  };
}

export async function buildAndroidAssetLinks(): Promise<Array<Record<string, unknown>> | null> {
  const cfg = await getDeepLinkConfig();
  if (!cfg.androidPackage || cfg.androidFingerprints.length === 0) return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: cfg.androidPackage,
        sha256_cert_fingerprints: cfg.androidFingerprints,
      },
    },
  ];
}
