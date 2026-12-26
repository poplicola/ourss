// Structured digest data types

export interface DigestArticle {
  articleId: string;
  title: string;
  url: string;
  feedName: string;
  feedId: string;
  insight: string;
  actions: string[]; // e.g., ['read', 'liked', 'shared']
  shareNote?: string;
  commentCount?: number;
  commentInsight?: string;
}

export interface TopicCluster {
  theme: string;
  articleCount: number;
  description: string;
}

export interface FeedSuggestion {
  feedId?: string; // Existing feed in system
  title: string;
  description: string;
  reason: string; // Why this feed is recommended
  url?: string; // For external feed suggestions
}

export interface WeakSignalFeed {
  title: string;
  url: string;
  siteUrl?: string;
  subscriberCount: number;
  reason: string; // Why this hidden gem matches their interests
  recentArticles: string[]; // Recent article titles
}

export interface NicheFeedSuggestion {
  title: string;
  description: string;
  url: string; // RSS feed URL
  reason: string; // Why this matches their interests
  author?: string; // Author/creator name if personal blog
  isPersonalBlog?: boolean;
}

export interface DigestSection {
  type: 'opening' | 'key_themes' | 'highlights' | 'quick_stats' | 'reading_insights' | 'suggestions' | 'weak_signals' | 'niche_suggestions' | 'closing';
  title: string;
  subtitle?: string; // For weak_signals and niche_suggestions
  description?: string; // For weak_signals and niche_suggestions
  content?: string; // For text-based sections
  themes?: string[]; // For key_themes
  articles?: DigestArticle[]; // For highlights
  topicClusters?: TopicCluster[]; // For reading_insights
  discoveryMetrics?: {
    newFeedsDiscovered: number;
    topicDiversity: number; // 0-10 scale
    serendipityMoments: string[]; // Unexpected connections
  };
  socialEngagement?: {
    mostDiscussed: string[]; // Article titles
    mostShared: string[]; // Article titles
    engagementInsight: string;
  };
  feedSuggestions?: FeedSuggestion[]; // For suggestions section (legacy)
  feeds?: WeakSignalFeed[] | NicheFeedSuggestion[]; // For weak_signals and niche_suggestions
}

export interface StructuredDigest {
  summary: string;
  sections: DigestSection[];
}

export interface DigestMetrics {
  reads: number;
  likes: number;
  shares: number;
  comments: number;
  articleCount: number;
  uniqueFeeds: number;
  commentsReceived: number;
}
