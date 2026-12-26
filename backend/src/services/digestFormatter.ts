import { StructuredDigest, DigestSection, DigestArticle, FeedSuggestion } from '../types/digest';

/**
 * Format structured digest data into markdown content with embedded links and metadata
 */
export function formatDigestContent(structuredDigest: StructuredDigest): string {
  const sections = structuredDigest.sections.map(section => formatSection(section)).join('\n\n');
  return sections;
}

function formatSection(section: DigestSection): string {
  const parts: string[] = [];

  // Add section title
  parts.push(`## ${section.title}\n`);

  switch (section.type) {
    case 'opening':
    case 'closing':
      if (section.content) {
        parts.push(section.content);
      }
      break;

    case 'key_themes':
      if (section.themes && section.themes.length > 0) {
        parts.push(`This week's reading revealed several compelling threads: **${section.themes.join(', ')}**.`);
        parts.push('');
      }
      if (section.content) {
        parts.push(section.content);
      }
      break;

    case 'highlights':
      if (section.articles && section.articles.length > 0) {
        section.articles.forEach((article, index) => {
          parts.push(formatArticleHighlight(article));
          // Add spacing between articles
          if (index < section.articles!.length - 1) {
            parts.push('');
          }
        });
      }
      break;

    case 'quick_stats':
      if (section.content) {
        parts.push(section.content);
      }
      break;

    case 'reading_insights':
      // Topic clusters
      if (section.topicClusters && section.topicClusters.length > 0) {
        parts.push('### Topic Connections\n');
        parts.push('<div class="digest-insight-card">');
        section.topicClusters.forEach((cluster) => {
          parts.push(`<div class="digest-topic-cluster">`);
          parts.push(`<div class="digest-topic-theme">${cluster.theme}</div>`);
          parts.push(`<div class="digest-topic-description">(${cluster.articleCount} article${cluster.articleCount !== 1 ? 's' : ''}) ${cluster.description}</div>`);
          parts.push(`</div>`);
        });
        parts.push('</div>\n');
      }

      // Discovery metrics
      if (section.discoveryMetrics) {
        parts.push('### Discovery & Exploration\n');
        parts.push('<div class="digest-insight-card">');
        const metrics = section.discoveryMetrics;
        parts.push(`<p>This week you discovered <span class="digest-metric-highlight">${metrics.newFeedsDiscovered} new feed${metrics.newFeedsDiscovered !== 1 ? 's' : ''}</span> and explored <span class="digest-metric-highlight">${metrics.topicDiversity}/10</span> on the topic diversity scale.</p>`);

        if (metrics.serendipityMoments && metrics.serendipityMoments.length > 0) {
          parts.push('<p class="mt-4 font-semibold text-gray-900 dark:text-white">Serendipitous Connections:</p>');
          parts.push('<div class="digest-serendipity-list">');
          metrics.serendipityMoments.forEach(moment => {
            parts.push(`<div class="digest-serendipity-item">${moment}</div>`);
          });
          parts.push('</div>');
        }
        parts.push('</div>\n');
      }

      // Social engagement
      if (section.socialEngagement) {
        parts.push('### Social Engagement\n');
        parts.push('<div class="digest-insight-card">');
        parts.push(`<p>${section.socialEngagement.engagementInsight}</p>`);

        if (section.socialEngagement.mostDiscussed.length > 0) {
          parts.push('<p class="mt-4 font-semibold text-gray-900 dark:text-white">Most Discussed:</p>');
          parts.push('<div class="digest-discussed-list">');
          section.socialEngagement.mostDiscussed.forEach(title => {
            parts.push(`<div class="digest-discussed-item">${title}</div>`);
          });
          parts.push('</div>');
        }
        parts.push('</div>\n');
      }

      // General content
      if (section.content) {
        parts.push(section.content);
      }
      break;

    case 'suggestions':
      if (section.feedSuggestions && section.feedSuggestions.length > 0) {
        parts.push('Based on your reading patterns this week, you might enjoy:\n');
        section.feedSuggestions.forEach(suggestion => {
          parts.push(formatFeedSuggestion(suggestion));
          parts.push('');
        });
      }
      break;

    case 'weak_signals':
      if (section.subtitle) {
        parts.push(`*${section.subtitle}*\n`);
      }
      if (section.description) {
        parts.push(`${section.description}\n`);
      }
      if (section.feeds && section.feeds.length > 0) {
        section.feeds.forEach((feed, index) => {
          parts.push(formatWeakSignalFeed(feed));
          if (index < section.feeds!.length - 1) {
            parts.push('');
          }
        });
      }
      break;

    case 'niche_suggestions':
      if (section.subtitle) {
        parts.push(`*${section.subtitle}*\n`);
      }
      if (section.description) {
        parts.push(`${section.description}\n`);
      }
      if (section.feeds && section.feeds.length > 0) {
        section.feeds.forEach((feed, index) => {
          parts.push(formatNicheFeedSuggestion(feed));
          if (index < section.feeds!.length - 1) {
            parts.push('');
          }
        });
      }
      break;
  }

  return parts.join('\n');
}

function formatArticleHighlight(article: DigestArticle): string {
  const parts: string[] = [];

  // Wrap article in a card div with data attributes for click handling
  parts.push(`<div class="digest-article-card" data-article-id="${article.articleId}" data-feed-id="${article.feedId}">`);

  // Article title as H3 with metadata
  parts.push(`<h3 class="digest-article-title">${article.title}</h3>`);

  // Source info with actions
  const actionsText = article.actions.length > 0
    ? ` (${article.actions.join(', ')})`
    : '';
  parts.push(`<p class="digest-article-source">From ${article.feedName}${actionsText}</p>\n`);

  // Main insight
  parts.push(`<p>${article.insight}</p>`);

  // Share note if present
  if (article.shareNote) {
    parts.push(`\n<blockquote><p>Your note: "${article.shareNote}"</p></blockquote>`);
  }

  // Comment insight if present
  if (article.commentCount && article.commentCount > 0) {
    const commentText = article.commentCount === 1 ? 'comment' : 'comments';
    parts.push(`\n<p class="text-sm text-gray-600 dark:text-gray-400"><em>${article.commentCount} ${commentText}</em>${article.commentInsight ? `: ${article.commentInsight}` : ''}</p>`);
  }

  // Close card div
  parts.push(`</div>`);

  return parts.join('\n');
}

function formatFeedSuggestion(suggestion: FeedSuggestion): string {
  // Use HTML for feed suggestions to make them easier to style and interact with
  const feedUrl = suggestion.url || '';
  const feedId = suggestion.feedId || '';

  return `<div class="digest-feed-suggestion" data-feed-url="${feedUrl}" data-feed-id="${feedId}">
  <div class="digest-feed-title">${suggestion.title}</div>
  <div class="digest-feed-description">${suggestion.description}</div>
  <div class="digest-feed-reason">Why you'd like this: ${suggestion.reason}</div>
</div>`;
}

function formatWeakSignalFeed(feed: any): string {
  const parts: string[] = [];

  // Use digest-feed-suggestion class so the click handler works
  parts.push(`<div class="digest-feed-suggestion digest-weak-signal-card" data-feed-url="${feed.url || ''}">`);

  // Feed title and subscriber count
  parts.push(`<h3 class="digest-feed-title">${feed.title}</h3>`);
  parts.push(`<p class="digest-subscriber-count">Only ${feed.subscriberCount} subscriber${feed.subscriberCount !== 1 ? 's' : ''} • Hidden gem</p>\n`);

  // Reason
  parts.push(`<p>${feed.reason}</p>`);

  // Recent articles
  if (feed.recentArticles && feed.recentArticles.length > 0) {
    parts.push(`\n<p class="text-sm text-gray-600 dark:text-gray-400"><strong>Recent articles:</strong></p>`);
    parts.push(`<ul class="digest-article-list">`);
    feed.recentArticles.forEach((article: string) => {
      parts.push(`  <li>${article}</li>`);
    });
    parts.push(`</ul>`);
  }

  // Subscribe button (not an actual link - handled by click event)
  parts.push(`\n<p class="text-sm text-accent-600 hover:text-accent-700 font-medium cursor-pointer">Subscribe to feed →</p>`);

  parts.push(`</div>`);

  return parts.join('\n');
}

function formatNicheFeedSuggestion(feed: any): string {
  const parts: string[] = [];

  // Use digest-feed-suggestion class so the click handler works
  parts.push(`<div class="digest-feed-suggestion digest-niche-feed-card" data-feed-url="${feed.url || ''}">`);

  // Feed title and author
  const authorInfo = feed.author ? ` by ${feed.author}` : '';
  const blogType = feed.isPersonalBlog ? ' <span class="digest-personal-blog-badge">Personal Blog</span>' : '';
  parts.push(`<h3 class="digest-feed-title">${feed.title}${authorInfo}${blogType}</h3>\n`);

  // Description
  if (feed.description) {
    parts.push(`<p class="digest-feed-description">${feed.description}</p>\n`);
  }

  // Reason
  parts.push(`<p>${feed.reason}</p>`);

  // Subscribe button (not an actual link - handled by click event)
  parts.push(`\n<p class="text-sm text-accent-600 hover:text-accent-700 font-medium cursor-pointer">Subscribe to feed →</p>`);

  parts.push(`</div>`);

  return parts.join('\n');
}

/**
 * Parse metadata from formatted content (for frontend use)
 */
export function parseDigestMetadata(content: string): {
  articleLinks: Map<string, { articleId: string; feedId: string }>;
  feedLinks: Map<string, { feedId?: string; url?: string }>;
} {
  const articleLinks = new Map<string, { articleId: string; feedId: string }>();
  const feedLinks = new Map<string, { feedId?: string; url?: string }>();

  // Extract article metadata
  const articleMatches = content.matchAll(/<!-- article:([^:]+):([^:]+) -->/g);
  for (const match of articleMatches) {
    const [, articleId, feedId] = match;
    articleLinks.set(articleId, { articleId, feedId });
  }

  // Extract feed metadata
  const feedMatches = content.matchAll(/<!-- feed:([^:]+) -->/g);
  for (const match of feedMatches) {
    const [, feedId] = match;
    feedLinks.set(feedId, { feedId });
  }

  const feedUrlMatches = content.matchAll(/<!-- feedUrl:([^:]+) -->/g);
  for (const match of feedUrlMatches) {
    const [, url] = match;
    feedLinks.set(url, { url });
  }

  return { articleLinks, feedLinks };
}
