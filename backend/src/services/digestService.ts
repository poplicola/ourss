import { excludedUsers } from './moderationService';
import { prisma } from '../config/database';
import { env } from '../config/env';
import { StructuredDigest } from '../types/digest';
import { formatDigestContent } from './digestFormatter';
import { io } from '../index';
import { callLlmJson, LlmModel } from './llmService';
import { generateRecapForUser, recapToMarkdown, RecapItem } from './recapService';

export interface DigestActivity {
  reads: number;
  likes: number;
  shares: number;
  comments: number;
  articles: Array<{
    id: string;
    title: string;
    excerpt?: string;
    url: string;
    publishedAt?: Date;
    feedTitle: string;
    feedId: string;
    readAt?: Date;
    likedAt?: Date;
    sharedAt?: Date;
    shareNote?: string;
    commentCount?: number;
    commentsOnArticle?: Array<{
      content: string;
      createdAt: Date;
      userName: string;
    }>;
  }>;
  uniqueFeeds: number;
  feedsList: Array<{ id: string; title: string }>;
  weakSignalFeeds: Array<{
    id: string;
    title: string;
    description?: string;
    url: string;
    siteUrl?: string;
    subscriberCount: number;
    matchedKeywords: string[];
    recentArticleTitles: string[];
  }>;
}

export interface InstanceActivity {
  totalReads: number;
  totalLikes: number;
  totalShares: number;
  totalComments: number;
  activeUsers: number;
  topSharedArticles: Array<{
    id: string;
    title: string;
    excerpt?: string;
    url: string;
    shareCount: number;
    likeCount: number;
    feedTitle: string;
  }>;
  topFeeds: Array<{
    title: string;
    articleCount: number;
  }>;
}

/**
 * Find "weak signal" feeds - low subscriber feeds that match user's interests
 */
async function findWeakSignalFeeds(
  userId: string,
  engagedArticles: Array<{ title: string; excerpt?: string; feedId: string }>
): Promise<Array<{
  id: string;
  title: string;
  description?: string;
  url: string;
  siteUrl?: string;
  subscriberCount: number;
  matchedKeywords: string[];
  recentArticleTitles: string[];
}>> {
  try {
    // Extract keywords from articles user engaged with (liked, shared)
    const allText = engagedArticles
      .map(a => `${a.title} ${a.excerpt || ''}`)
      .join(' ')
      .toLowerCase();

    // Simple keyword extraction (remove common stop words)
    const stopWords = new Set([
      'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
      'of', 'with', 'by', 'from', 'as', 'is', 'was', 'are', 'were', 'been',
      'be', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should',
      'could', 'may', 'might', 'must', 'can', 'this', 'that', 'these', 'those',
      'i', 'you', 'he', 'she', 'it', 'we', 'they', 'what', 'which', 'who',
      'when', 'where', 'why', 'how', 'all', 'each', 'every', 'both', 'few',
      'more', 'most', 'other', 'some', 'such', 'no', 'nor', 'not', 'only',
      'own', 'same', 'so', 'than', 'too', 'very', 'just', 'about', 'into'
    ]);

    const words = allText.match(/\b[a-z]{4,}\b/g) || [];
    const keywordFreq = new Map<string, number>();

    words.forEach(word => {
      if (!stopWords.has(word)) {
        keywordFreq.set(word, (keywordFreq.get(word) || 0) + 1);
      }
    });

    // Get top keywords (appearing at least twice)
    const topKeywords = Array.from(keywordFreq.entries())
      .filter(([_, count]) => count >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([word]) => word);

    if (topKeywords.length === 0) {
      return [];
    }

    // Get user's current subscriptions to exclude them
    const userSubscriptions = await prisma.subscription.findMany({
      where: { userId },
      select: { feedId: true },
    });
    const subscribedFeedIds = new Set(userSubscriptions.map(s => s.feedId));

    // Also exclude feeds user has already engaged with
    const engagedFeedIds = new Set(engagedArticles.map(a => a.feedId));

    // Find feeds with ≤3 subscribers (weak signals), bounded to avoid full-DB scans per user
    const feedsWithSubscriberCount = await prisma.feed.findMany({
      where: {
        subscriptions: { some: {} },
        id: { notIn: Array.from(new Set([...subscribedFeedIds, ...engagedFeedIds])) },
      },
      take: 200,
      select: {
        id: true,
        title: true,
        description: true,
        url: true,
        siteUrl: true,
        _count: {
          select: { subscriptions: true },
        },
        articles: {
          take: 5,
          orderBy: { publishedAt: 'desc' },
          select: {
            title: true,
            excerpt: true,
          },
        },
      },
    });

    // Filter and score feeds
    const scoredFeeds = feedsWithSubscriberCount
      .filter(feed =>
        feed._count.subscriptions <= 3 &&
        feed._count.subscriptions > 0 && // Has at least 1 subscriber (someone discovered it)
        !subscribedFeedIds.has(feed.id) &&
        !engagedFeedIds.has(feed.id) &&
        feed.articles.length > 0
      )
      .map(feed => {
        // Score feed based on keyword matches in recent articles
        const feedText = feed.articles
          .map(a => `${a.title} ${a.excerpt || ''}`)
          .join(' ')
          .toLowerCase();

        const matchedKeywords: string[] = [];
        let score = 0;

        topKeywords.forEach(keyword => {
          const regex = new RegExp(`\\b${keyword}\\b`, 'gi');
          const matches = (feedText.match(regex) || []).length;
          if (matches > 0) {
            matchedKeywords.push(keyword);
            score += matches;
          }
        });

        return {
          id: feed.id,
          title: feed.title,
          description: feed.description || undefined,
          url: feed.url,
          siteUrl: feed.siteUrl || undefined,
          subscriberCount: feed._count.subscriptions,
          matchedKeywords,
          recentArticleTitles: feed.articles.slice(0, 3).map(a => a.title),
          score,
        };
      })
      .filter(feed => feed.score > 0) // Only feeds with keyword matches
      .sort((a, b) => b.score - a.score) // Sort by relevance
      .slice(0, 3); // Top 3

    return scoredFeeds;
  } catch (error) {
    console.error('Error finding weak signal feeds:', error);
    return [];
  }
}

/**
 * Fetch user's personal activity for a date range
 */
export async function fetchUserActivity(
  userId: string,
  startDate: Date,
  endDate: Date
): Promise<DigestActivity> {
  // Fetch all activity in parallel
  const [reads, likes, shares, comments] = await Promise.all([
    prisma.readArticle.findMany({
      where: {
        userId,
        readAt: { gte: startDate, lte: endDate },
      },
      include: {
        article: {
          include: { feed: true },
        },
      },
      orderBy: { readAt: 'desc' },
    }),
    prisma.like.findMany({
      where: {
        userId,
        likedAt: { gte: startDate, lte: endDate },
      },
      include: {
        article: {
          include: { feed: true },
        },
      },
      orderBy: { likedAt: 'desc' },
    }),
    prisma.share.findMany({
      where: {
        userId,
        createdAt: { gte: startDate, lte: endDate },
      },
      include: {
        article: {
          include: { feed: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.comment.findMany({
      where: {
        userId,
        createdAt: { gte: startDate, lte: endDate },
      },
      include: {
        article: {
          include: { feed: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    }),
  ]);

  // Combine all articles and deduplicate
  const articleMap = new Map<string, any>();

  reads.forEach((r) => {
    if (!articleMap.has(r.article.id)) {
      articleMap.set(r.article.id, {
        id: r.article.id,
        title: r.article.title,
        excerpt: r.article.excerpt || undefined,
        url: r.article.url,
        publishedAt: r.article.publishedAt || undefined,
        feedTitle: r.article.feed.title,
        feedId: r.article.feed.id,
        readAt: r.readAt,
      });
    }
  });

  likes.forEach((l) => {
    const existing = articleMap.get(l.article.id);
    if (existing) {
      existing.likedAt = l.likedAt;
    } else {
      articleMap.set(l.article.id, {
        id: l.article.id,
        title: l.article.title,
        excerpt: l.article.excerpt || undefined,
        url: l.article.url,
        publishedAt: l.article.publishedAt || undefined,
        feedTitle: l.article.feed.title,
        feedId: l.article.feed.id,
        likedAt: l.likedAt,
      });
    }
  });

  shares.forEach((s) => {
    const existing = articleMap.get(s.article.id);
    if (existing) {
      existing.sharedAt = s.createdAt;
      existing.shareNote = s.note || undefined;
    } else {
      articleMap.set(s.article.id, {
        id: s.article.id,
        title: s.article.title,
        excerpt: s.article.excerpt || undefined,
        url: s.article.url,
        publishedAt: s.article.publishedAt || undefined,
        feedTitle: s.article.feed.title,
        feedId: s.article.feed.id,
        sharedAt: s.createdAt,
        shareNote: s.note || undefined,
      });
    }
  });

  // Collect comment data for articles
  const articleIds = Array.from(articleMap.keys());

  // Get ALL comments on these articles (for context about community discussion)
  const allArticleComments = await prisma.comment.findMany({
    where: {
      articleId: { in: articleIds },
      userId: { notIn: await excludedUsers(userId) },
      createdAt: { gte: startDate, lte: endDate },
    },
    include: {
      user: {
        select: { username: true, displayName: true },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  // Group comments by article
  const commentsByArticle = new Map<string, any[]>();
  const userCommentsByArticle = new Map<string, number>(); // Count of USER's own comments

  allArticleComments.forEach(comment => {
    if (!commentsByArticle.has(comment.articleId)) {
      commentsByArticle.set(comment.articleId, []);
    }
    commentsByArticle.get(comment.articleId)!.push({
      content: comment.content,
      createdAt: comment.createdAt,
      userName: comment.user.displayName || comment.user.username,
      isUserComment: comment.userId === userId,
    });

    // Count user's own comments for engagement scoring
    if (comment.userId === userId) {
      userCommentsByArticle.set(
        comment.articleId,
        (userCommentsByArticle.get(comment.articleId) || 0) + 1
      );
    }
  });

  // Add comment data to articles
  articleMap.forEach((article, articleId) => {
    const allComments = commentsByArticle.get(articleId) || [];
    const userCommentCount = userCommentsByArticle.get(articleId) || 0;

    article.commentCount = allComments.length; // Total comments for context
    article.userCommentCount = userCommentCount; // User's own comments for scoring
    article.commentsOnArticle = allComments;
  });

  // Calculate unique feeds and feed list
  const feedMap = new Map<string, string>();
  articleMap.forEach(article => {
    if (!feedMap.has(article.feedId)) {
      feedMap.set(article.feedId, article.feedTitle);
    }
  });

  const feedsList = Array.from(feedMap.entries()).map(([id, title]) => ({ id, title }));

  // Find weak signal feeds based on articles user engaged with (liked, shared)
  const engagedArticles = Array.from(articleMap.values()).filter(
    article => article.likedAt || article.sharedAt
  );
  const weakSignalFeeds = await findWeakSignalFeeds(userId, engagedArticles);

  // Sort articles by engagement weight (prioritize shared/liked over just read)
  const sortedArticles = Array.from(articleMap.values()).sort((a, b) => {
    // Calculate engagement score for each article based on USER's actions only
    const scoreA =
      (a.sharedAt ? 5 : 0) +        // Shared = 5 points (highest priority)
      (a.likedAt ? 3 : 0) +          // Liked = 3 points
      (a.userCommentCount ? a.userCommentCount * 2 : 0) +  // Each USER comment = 2 points
      (a.readAt ? 1 : 0);            // Read = 1 point (lowest)

    const scoreB =
      (b.sharedAt ? 5 : 0) +
      (b.likedAt ? 3 : 0) +
      (b.userCommentCount ? b.userCommentCount * 2 : 0) +
      (b.readAt ? 1 : 0);

    // Sort by score descending, then by most recent activity
    if (scoreA !== scoreB) {
      return scoreB - scoreA;
    }

    // If scores are equal, sort by most recent activity
    const mostRecentA = Math.max(
      a.sharedAt?.getTime() || 0,
      a.likedAt?.getTime() || 0,
      a.readAt?.getTime() || 0
    );
    const mostRecentB = Math.max(
      b.sharedAt?.getTime() || 0,
      b.likedAt?.getTime() || 0,
      b.readAt?.getTime() || 0
    );

    return mostRecentB - mostRecentA;
  });

  return {
    reads: reads.length,
    likes: likes.length,
    shares: shares.length,
    comments: comments.length,
    articles: sortedArticles,
    uniqueFeeds: feedMap.size,
    feedsList,
    weakSignalFeeds,
  };
}

/**
 * Fetch instance-wide activity for a date range
 */
export async function fetchInstanceActivity(
  startDate: Date,
  endDate: Date
): Promise<InstanceActivity> {
  const [
    totalReads,
    totalLikes,
    totalShares,
    totalComments,
    activeUsers,
    articleShares,
  ] = await Promise.all([
    prisma.readArticle.count({
      where: { readAt: { gte: startDate, lte: endDate } },
    }),
    prisma.like.count({
      where: { likedAt: { gte: startDate, lte: endDate } },
    }),
    prisma.share.count({
      where: { createdAt: { gte: startDate, lte: endDate } },
    }),
    prisma.comment.count({
      where: { createdAt: { gte: startDate, lte: endDate } },
    }),
    prisma.user.count({
      where: {
        OR: [
          { readArticles: { some: { readAt: { gte: startDate, lte: endDate } } } },
          { likes: { some: { likedAt: { gte: startDate, lte: endDate } } } },
          { shares: { some: { createdAt: { gte: startDate, lte: endDate } } } },
          { comments: { some: { createdAt: { gte: startDate, lte: endDate } } } },
        ],
      },
    }),
    // Get articles with share/like counts
    prisma.article.findMany({
      where: {
        OR: [
          { shares: { some: { createdAt: { gte: startDate, lte: endDate } } } },
          { likes: { some: { likedAt: { gte: startDate, lte: endDate } } } },
        ],
      },
      include: {
        feed: true,
        shares: {
          where: { createdAt: { gte: startDate, lte: endDate } },
        },
        likes: {
          where: { likedAt: { gte: startDate, lte: endDate } },
        },
      },
      take: 20,
    }),
  ]);

  // Sort by engagement (shares + likes) and get top 10
  const topSharedArticles = articleShares
    .map((article) => ({
      id: article.id,
      title: article.title,
      excerpt: article.excerpt || undefined,
      url: article.url,
      shareCount: article.shares.length,
      likeCount: article.likes.length,
      feedTitle: article.feed.title,
      totalEngagement: article.shares.length + article.likes.length,
    }))
    .sort((a, b) => b.totalEngagement - a.totalEngagement)
    .slice(0, 10)
    .map(({ totalEngagement, ...rest }) => rest);

  // Get top feeds by article engagement
  const feedEngagement = new Map<string, { title: string; count: number }>();
  articleShares.forEach((article) => {
    const engagement = article.shares.length + article.likes.length;
    const existing = feedEngagement.get(article.feedId);
    if (existing) {
      existing.count += engagement;
    } else {
      feedEngagement.set(article.feedId, {
        title: article.feed.title,
        count: engagement,
      });
    }
  });

  const topFeeds = Array.from(feedEngagement.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map(({ title, count }) => ({ title, articleCount: count }));

  return {
    totalReads,
    totalLikes,
    totalShares,
    totalComments,
    activeUsers,
    topSharedArticles,
    topFeeds,
  };
}

/**
 * Generate AI digest using the LLM
 */
export async function generateAIDigest(
  activity: DigestActivity | InstanceActivity,
  type: 'personal' | 'instance',
  username?: string
): Promise<{ summary: string; content: string }> {
  const isPersonal = type === 'personal';
  const personalActivity = isPersonal ? (activity as DigestActivity) : null;
  const instanceActivity = !isPersonal ? (activity as InstanceActivity) : null;

  // Build prompt based on type
  let prompt = '';

  if (isPersonal && personalActivity) {
    prompt = `You are creating a personalized weekly digest called "AI on the Edges" for ${username || 'a user'}. This is inspired by Jason Fried's concept - a thoughtful, Sunday newspaper-style summary that uses AI subtly to enhance the reading experience, not dominate it.

Based on the following activity from the past week, create a warm, insightful digest:

**Activity Summary:**
- Articles read: ${personalActivity.reads}
- Articles liked: ${personalActivity.likes}
- Articles shared: ${personalActivity.shares}
- Comments made: ${personalActivity.comments}

**Articles Engaged With:**
${personalActivity.articles.slice(0, 20).map((article, i) => {
  const actions = [];
  if (article.readAt) actions.push('read');
  if (article.likedAt) actions.push('liked');
  if (article.sharedAt) actions.push('shared');
  return `${i + 1}. "${article.title}" from ${article.feedTitle} (${actions.join(', ')})${article.shareNote ? `\n   Note: "${article.shareNote}"` : ''}`;
}).join('\n')}

Create a digest with:
1. A brief, friendly summary (2-3 sentences) - this will be shown as a preview
2. Full content in markdown format with these sections:
   - **Opening**: A warm, personal greeting about the week
   - **Key Themes**: What patterns or topics emerged from their reading
   - **Highlights**: 3-5 noteworthy articles they engaged with. IMPORTANT: Format each article as its own subsection with:
     * Use ### heading for the article title
     * Add a paragraph explaining why it might have resonated
     * Leave clear spacing between each article
   - **Reading Insights**: Gentle observations about their reading habits or interests
   - **Looking Forward**: A thoughtful closing

FORMATTING REQUIREMENTS:
- Use ## for main section headings (Opening, Key Themes, etc.)
- Use ### for article titles within the Highlights section
- Use paragraphs (not lists) to describe each article
- Add blank lines between sections for better readability
- Do NOT use numbered or bulleted lists for the article highlights

Keep the tone conversational, insightful, and helpful. Avoid being overly promotional or robotic. Think "Sunday newspaper column" not "AI report."

Return your response in this exact JSON format:
{
  "summary": "Your 2-3 sentence preview here",
  "content": "Your full markdown digest here"
}`;
  } else if (instanceActivity) {
    prompt = `You are creating a community-wide weekly digest called "AI on the Edges" for an RSS reader instance. This is inspired by Jason Fried's concept - a thoughtful, Sunday newspaper-style summary of what the community discovered and shared this week.

Based on the following instance activity from the past week:

**Community Activity:**
- Total articles read: ${instanceActivity.totalReads}
- Total likes: ${instanceActivity.totalLikes}
- Total shares: ${instanceActivity.totalShares}
- Total comments: ${instanceActivity.totalComments}
- Active users: ${instanceActivity.activeUsers}

**Most Shared & Liked Articles:**
${instanceActivity.topSharedArticles.map((article, i) =>
  `${i + 1}. "${article.title}" from ${article.feedTitle}\n   ${article.shareCount} shares, ${article.likeCount} likes`
).join('\n')}

**Trending Feeds:**
${instanceActivity.topFeeds.map((feed, i) =>
  `${i + 1}. ${feed.title} (${feed.articleCount} engaged articles)`
).join('\n')}

Create a digest with:
1. A brief community summary (2-3 sentences) - this will be shown as a preview
2. Full content in markdown format with these sections:
   - **Week in Review**: Overview of community activity
   - **Trending Topics**: What the community was reading and discussing
   - **Top Discoveries**: The most shared and discussed articles. IMPORTANT: Format each article as its own subsection with:
     * Use ### heading for the article title
     * Add a paragraph with context about why it was popular
     * Leave clear spacing between each article
   - **Community Pulse**: Insights about reading patterns and engagement
   - **This Week's Voices**: Note about active discussions if there were comments

FORMATTING REQUIREMENTS:
- Use ## for main section headings (Week in Review, Trending Topics, etc.)
- Use ### for article titles within the Top Discoveries section
- Use paragraphs (not lists) to describe each article
- Add blank lines between sections for better readability
- Do NOT use numbered or bulleted lists for the article discoveries

Keep the tone warm, community-focused, and insightful. Think "community newsletter" not "analytics report."

Return your response in this exact JSON format:
{
  "summary": "Your 2-3 sentence preview here",
  "content": "Your full markdown digest here"
}`;
  }

  try {
    const parsed = await callLlmJson<{ summary?: string; content?: string }>({
      model: LlmModel.Digest,
      systemPrompt: 'You are a thoughtful editor creating personalized weekly digests. Your writing is warm, insightful, and conversational. Always respond with the JSON object the user requests, with no preamble or markdown fences.',
      prompt,
    });
    return {
      summary: parsed.summary || 'Your weekly digest is ready',
      content: parsed.content || 'No content generated',
    };
  } catch (error) {
    console.error('Error generating AI digest:', error);
    throw new Error('Failed to generate digest');
  }
}

/**
 * Generate structured AI digest using the LLM (new format)
 */
export async function generateStructuredAIDigest(
  activity: DigestActivity | InstanceActivity,
  type: 'personal' | 'instance',
  username?: string
): Promise<StructuredDigest> {
  const isPersonal = type === 'personal';
  const personalActivity = isPersonal ? (activity as DigestActivity) : null;
  const instanceActivity = !isPersonal ? (activity as InstanceActivity) : null;

  // Build prompt based on type
  let prompt = '';

  if (isPersonal && personalActivity) {
    prompt = `You are the weekly digest writer for ourss, a personal RSS reading tool.

Your job: Create a concise, grounded weekly digest for ${username || 'this user'}, based on their actual reading activity and engagement.

VOICE & PERSONALIZATION:
- Write directly to the user in second person ("You read...", "This connects to your interest in...")
- Tone: thoughtful, curious, mildly skeptical of hype
- Avoid corporate/marketing language and clichés like "it's fascinating to see"
- Skip cheesy openers like "Hey there!" or "Alright, that's it for this week."
- Assume the user is smart and familiar with general concepts - don't explain basics
- Maximum ~400 words total

GROUNDING & CONSTRAINTS (CRITICAL):
- You must ONLY reference articles, feeds, and stats present in the data below
- Do NOT invent article titles, feed names, authors, or URLs
- Do NOT make up numbers or metrics not in the data
- When discussing themes, anchor them in specific articles by title and source
- Light inference from titles/tags is OK, but ground it in actual articles

**Activity Summary:**
- Articles read: ${personalActivity.reads}
- Articles liked: ${personalActivity.likes}
- Articles shared: ${personalActivity.shares}
- Comments made: ${personalActivity.comments}
- Unique feeds: ${personalActivity.uniqueFeeds}

**Articles Engaged With (Sorted by Your Engagement - Shared/Liked First):**
${personalActivity.articles.slice(0, 30).map((article, i) => {
  const actions = [];
  if (article.readAt) actions.push('read');
  if (article.likedAt) actions.push('liked');
  if (article.sharedAt) actions.push('shared');

  let articleStr = `${i + 1}. "${article.title}" from ${article.feedTitle}
   Article ID: ${article.id}
   Feed ID: ${article.feedId}
   URL: ${article.url}
   Actions: ${actions.join(', ')}`;

  if (article.shareNote) {
    articleStr += `\n   Share note: "${article.shareNote}"`;
  }

  if (article.commentCount && article.commentCount > 0) {
    articleStr += `\n   Comments (${article.commentCount}):`;
    article.commentsOnArticle?.slice(0, 3).forEach(comment => {
      articleStr += `\n     - ${comment.userName}: "${comment.content}"`;
    });
  }

  return articleStr;
}).join('\n\n')}

**Feeds Read:**
${personalActivity.feedsList.map((feed, i) =>
  `${i + 1}. ${feed.title} (ID: ${feed.id})`
).join('\n')}

**Weak Signal Feeds (Hidden Gems in the Database):**
${personalActivity.weakSignalFeeds.length > 0 ? personalActivity.weakSignalFeeds.map((feed, i) =>
  `${i + 1}. ${feed.title}
   URL: ${feed.url}
   ${feed.siteUrl ? `Site: ${feed.siteUrl}` : ''}
   ${feed.description ? `Description: ${feed.description}` : ''}
   Subscribers: ${feed.subscriberCount} (very low - hidden gem!)
   Matched keywords: ${feed.matchedKeywords.join(', ')}
   Recent articles: ${feed.recentArticleTitles.join(', ')}`
).join('\n\n') : 'No weak signal feeds found'}

Create a structured digest with these sections. Return ONLY valid JSON matching this structure:

{
  "summary": "A single concise sentence (max 15 words) capturing the week's main theme",
  "sections": [
    {
      "type": "opening",
      "title": "This Week",
      "content": "Short intro (2-3 sentences): Name 1-2 main threads or themes in their reading this week. Briefly describe what felt different or notable (e.g., more AI, more longform, more history). Address the user directly."
    },
    {
      "type": "key_themes",
      "title": "Threads Worth Following",
      "themes": ["theme1", "theme2", "theme3"],
      "content": "2-3 short subsections (paragraphs). Each starts with a bold label (e.g., '**AI & Creativity**'). In 2-4 sentences, connect specific articles into that thread. Name articles and sources explicitly. Explain how they relate or contrast. Address the user: 'You've been exploring...'"
    },
    {
      "type": "highlights",
      "title": "What Stood Out",
      "articles": [
        {
          "articleId": "actual-article-id-from-data",
          "title": "Article Title",
          "url": "article-url",
          "feedName": "Feed Name",
          "feedId": "feed-id",
          "insight": "1-2 sentences on why this article mattered for THIS user. Tie to their interests or behavior (saved, reread, long read time). Example: 'This blends your interest in X and Y...' or 'Given how much time you spent with this...'",
          "actions": ["read", "liked"],
          "shareNote": "user's share note if present",
          "commentCount": 2,
          "commentInsight": "Brief insight about the discussion happening in comments if commentCount > 0"
        }
      ]
    },
    {
      "type": "quick_stats",
      "title": "Quick Stats",
      "content": "1-3 bullet points summarizing the numbers in plain language. Example: '- You read 23 articles this week, starring 7 of them.' Only include if stats are meaningful. Omit if data is incomplete."
    },
    {
      "type": "weak_signals",
      "title": "Weak Signals",
      "subtitle": "Niche feeds worth watching",
      "description": "Hidden gems with very few subscribers that match your interests",
      "feeds": [
        {
          "title": "Feed Title from weak signal data above",
          "url": "Feed URL from data",
          "siteUrl": "Site URL if available",
          "subscriberCount": 1,
          "reason": "1-2 sentences on why this might be worth following for THIS user. Point to specific article or angle. Example: 'Given your interest in X, this creator's take on Y might resonate.'",
          "recentArticles": ["Article 1", "Article 2"]
        }
      ]
    },
    {
      "type": "niche_suggestions",
      "title": "AI-Recommended Feeds",
      "subtitle": "Indie blogs and niche publications",
      "description": "Personal blogs you might not know about",
      "feeds": [
        {
          "title": "Suggested Feed Name",
          "description": "What this feed is about",
          "url": "https://example.com/feed.xml (MUST be a real, working RSS feed URL using standard patterns: /feed.xml, /rss.xml, /feed for Substack, /rss/ for Ghost)",
          "reason": "Why this matches their interests based on what they're sharing and liking. Keep it specific to THIS user.",
          "author": "Author/creator name if it's a personal blog",
          "isPersonalBlog": true
        }
      ]
    }
  ]
}

CRITICAL - WRITING STYLE:
- Address the user directly in second person: "You read...", "You've been exploring...", "This connects to your interest in..."
- Avoid first person: NO "I'm seeing...", "I noticed...", "After working on this..."
- Avoid clichés: NO "it's fascinating to see", "it's interesting how"
- Avoid analytical language: NO "The data shows", "Analysis reveals", "It is important to note"
- Prefer concrete references to specific articles over vague generalities
- Keep total output under ~400 words
- Do NOT add a closing/sign-off section - just end after the niche suggestions

REQUIREMENTS:
1. **Highlights section:** Include 3-5 articles with ACTUAL IDs, URLs from the data above
   - **CRITICAL PRIORITY ORDER** (articles are already sorted by this):
     1. Articles the user SHARED (especially with notes) - ALWAYS include these first
     2. Articles the user LIKED
     3. Articles the user COMMENTED on
     4. Articles the user only READ (lowest priority - avoid if possible)
   - **If an article was SHARED with a note, it MUST be in highlights and reference the note**
   - For articles with comments: weave in discussion naturally
   - Tie each article to THIS user's specific interests or behavior based on their share notes and engagement

2. **Threads Worth Following section:** 2-3 themes that emerged from their reading
   - Base on actual article topics/tags across different feeds
   - Look for surprising combinations (e.g., AI + craft, space + nostalgia)
   - Name specific articles and sources for each thread

3. **Quick Stats section:** Plain language summary of activity numbers
   - Only include if stats are meaningful
   - Format as bullet points: "- You read 23 articles this week, starring 7 of them."

4. **Weak Signals section:**
   - Use ONLY the weak signal feeds provided above (if any exist)
   - These are actual feeds in the database with ≤3 subscribers
   - Write compelling reasons based on matched keywords and recent articles
   - If no weak signal feeds exist, omit this section entirely

5. **Niche Suggestions section:**
   - Suggest 2-3 REAL indie blogs/personal feeds with working RSS URLs
   - Focus on individual creators, not mainstream publications
   - Match THIS user's actual interests based on what they're sharing and liking
   - URLs MUST be real and working
   - CRITICAL: Use standard RSS feed URL patterns:
     * Personal sites: /feed.xml or /rss.xml (NOT /feed/ or /rss)
     * Substack: /feed
     * Ghost: /rss/
   - ONLY suggest feeds you're highly confident exist

Return ONLY the JSON structure, no additional text.`;
  } else if (instanceActivity) {
    prompt = `You are the weekly digest writer for an ourss community instance.

Your job: Create a concise, grounded community digest showing what the group discovered and shared this week.

VOICE:
- Write about the community in third person ("The community explored...", "People were reading...", "This got shared because...")
- Tone: observational, curious, grounded in actual data
- Avoid corporate/marketing language and analytical jargon
- Keep it conversational and specific
- Maximum ~400 words total

GROUNDING & CONSTRAINTS (CRITICAL):
- ONLY reference articles, feeds, and stats in the data below
- Do NOT invent article titles, feed names, authors, or URLs
- Do NOT make up numbers or metrics
- Anchor themes in specific articles by title and source

Here's what happened this week:

**Community Activity:**
- Total articles read: ${instanceActivity.totalReads}
- Total likes: ${instanceActivity.totalLikes}
- Total shares: ${instanceActivity.totalShares}
- Total comments: ${instanceActivity.totalComments}
- Active users: ${instanceActivity.activeUsers}

**Most Shared & Liked Articles:**
${instanceActivity.topSharedArticles.map((article, i) =>
  `${i + 1}. "${article.title}" from ${article.feedTitle}
   Article ID: ${article.id}
   URL: ${article.url}
   ${article.shareCount} shares, ${article.likeCount} likes`
).join('\n\n')}

**Trending Feeds:**
${instanceActivity.topFeeds.map((feed, i) =>
  `${i + 1}. ${feed.title} (${feed.articleCount} engaged articles)`
).join('\n')}

Create a community digest with these sections. Return ONLY valid JSON:

{
  "summary": "A single concise sentence (max 15 words) about the community's main focus this week",
  "sections": [
    {
      "type": "opening",
      "title": "This Week in the Community",
      "content": "Short intro (2-3 sentences): Name 1-2 main threads the community explored. Describe what felt notable this week."
    },
    {
      "type": "key_themes",
      "title": "What Got Attention",
      "themes": ["theme1", "theme2", "theme3"],
      "content": "2-3 short subsections. Each starts with bold label. Connect specific articles into threads. Name articles and sources. Use 'The community explored...', 'People were reading about...'"
    },
    {
      "type": "highlights",
      "title": "Most Shared & Discussed",
      "articles": [
        {
          "articleId": "actual-article-id-from-data",
          "title": "Article Title",
          "url": "article-url",
          "feedName": "Feed Name",
          "feedId": "feed-id",
          "insight": "1-2 sentences on why this resonated with the community. What made it catch on.",
          "actions": ["shared", "liked"],
          "commentCount": 5,
          "commentInsight": "What the discussion was about if commentCount > 0"
        }
      ]
    },
    {
      "type": "quick_stats",
      "title": "Quick Stats",
      "content": "1-3 bullet points. Example: '- 23 articles shared across the community.' Only include if meaningful."
    }
  ]
}

CRITICAL - WRITING STYLE:
- Observational tone about the community ("People were reading...", "The community explored...")
- Avoid analytical jargon: NO "The community demonstrated", "Analysis shows", "Trends indicate"
- Avoid clichés: NO "it's fascinating to see", "it's interesting how"
- Concrete references to specific articles over vague generalities
- Keep under ~400 words total
- Do NOT add a closing/sign-off section

REQUIREMENTS:
1. **Highlights section:** 5-7 articles with ACTUAL IDs and URLs from the data
   - Focus on most shared and discussed articles
   - Explain what made each resonate with the community

2. **Threads section:** 2-3 themes that emerged from community reading
   - Base on actual article topics across feeds
   - Name specific articles and sources for each thread

3. **Quick Stats section:** Plain language summary
   - Format as bullet points
   - Only include if meaningful

Return ONLY the JSON structure, no additional text.`;
  }

  try {
    const parsed = await callLlmJson<StructuredDigest>({
      model: LlmModel.Digest,
      systemPrompt: 'You are the weekly digest writer for ourss. You write directly to users about their reading habits in second person. You are thoughtful, curious, grounded in actual data, and avoid hype or clichés. Return ONLY valid JSON matching the requested structure — no preamble, no markdown fences.',
      prompt,
    });

    // Validate structure
    if (!parsed.summary || !parsed.sections || !Array.isArray(parsed.sections)) {
      throw new Error('Invalid structured digest format from LLM');
    }

    // Filter niche_suggestions strictly to feeds already known in this instance's DB
    // (never auto-fetch arbitrary LLM-generated URLs — prevents indirect prompt-injection exfiltration)
    const nicheSuggestionsSection = parsed.sections.find(s => s.type === 'niche_suggestions');
    if (nicheSuggestionsSection && 'feeds' in nicheSuggestionsSection && Array.isArray(nicheSuggestionsSection.feeds)) {
      const candidateUrls = nicheSuggestionsSection.feeds
        .map((f: any) => typeof f?.url === 'string' ? f.url.trim() : '')
        .filter((u: string) => /^https?:\/\//i.test(u));
      const knownFeeds = candidateUrls.length > 0
        ? await prisma.feed.findMany({
            where: { url: { in: candidateUrls } },
            select: { url: true },
          })
        : [];
      const knownUrlSet = new Set(knownFeeds.map(f => f.url));
      const vettedFeeds = nicheSuggestionsSection.feeds.filter((f: any) => typeof f?.url === 'string' && knownUrlSet.has(f.url.trim()));
      nicheSuggestionsSection.feeds = vettedFeeds as any;

      if (vettedFeeds.length === 0) {
        parsed.sections = parsed.sections.filter(s => s.type !== 'niche_suggestions');
      }
    }

    return parsed;
  } catch (error) {
    console.error('Error generating structured AI digest:', error);
    throw new Error('Failed to generate structured digest');
  }
}

/**
 * True when the user (or the instance) did anything in the window.
 * Quiet week = no reads, likes, shares, or comments.
 */
function hasActivity(activity: DigestActivity | InstanceActivity, type: 'personal' | 'instance'): boolean {
  if (type === 'personal') {
    const a = activity as DigestActivity;
    return a.reads + a.likes + a.shares + a.comments > 0;
  }
  const a = activity as InstanceActivity;
  return a.totalReads + a.totalLikes + a.totalShares + a.totalComments > 0;
}

const QUIET_WEEK_NOTE = 'A quiet week — nothing read, so there is no summary this time. Here is what faded out of your feed unread.';

/**
 * Create a digest for a user.
 *
 * Quiet-week rule: if the user had no activity in the window, we do NOT call
 * the LLM for the "This Week" narrative. If there are Recap items, the digest
 * is the Recap alone with a one-line note. If there is no activity AND no
 * Recap, no digest row is created and no email is sent — returns null.
 */
// Digests created while email delivery is disabled (no RESEND_API_KEY); reset per run.
let unemailedDigestCount = 0;

export async function createDigest(
  userId: string,
  startDate: Date,
  endDate: Date,
  type: 'personal' | 'instance'
): Promise<any | null> {
  // Fetch user info including email and preferences
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      username: true,
      email: true,
      digestPreferences: true,
    },
  });

  if (!user) {
    throw new Error('User not found');
  }

  // Fetch activity based on type
  let activity: DigestActivity | InstanceActivity;
  if (type === 'personal') {
    activity = await fetchUserActivity(userId, startDate, endDate);
  } else {
    activity = await fetchInstanceActivity(startDate, endDate);
  }

  const active = hasActivity(activity, type);

  // Generate Reading Recap — Inkwell-style add-on listing posts that aged out unread.
  // Only meaningful for personal digests (instance digests aren't user-scoped).
  let recapItems: RecapItem[] = [];
  if (type === 'personal') {
    try {
      recapItems = await generateRecapForUser(userId, startDate, endDate);
    } catch (err) {
      console.error(`Recap generation failed for ${user.username}:`, err);
    }
  }

  if (!active && recapItems.length === 0) {
    console.log(`Quiet week for ${user.username}: no activity and no recap, skipping digest`);
    return null;
  }

  // Only spend an LLM call on the narrative when there was something to narrate.
  let structuredDigest: StructuredDigest | null = null;
  if (active) {
    structuredDigest = await generateStructuredAIDigest(activity, type, user.username);
  }

  // Format structured data into markdown content with embedded metadata
  const recapMarkdown = recapToMarkdown(recapItems);
  let content: string;
  let summary: string;
  if (structuredDigest) {
    const baseContent = formatDigestContent(structuredDigest);
    content = recapMarkdown ? `${baseContent}\n\n${recapMarkdown}` : baseContent;
    summary = structuredDigest.summary;
  } else {
    content = `${QUIET_WEEK_NOTE}\n\n${recapMarkdown}`;
    summary = QUIET_WEEK_NOTE;
  }

  // Prepare metadata
  const metadata = JSON.stringify(
    type === 'personal'
      ? {
          reads: (activity as DigestActivity).reads,
          likes: (activity as DigestActivity).likes,
          shares: (activity as DigestActivity).shares,
          comments: (activity as DigestActivity).comments,
          articleCount: (activity as DigestActivity).articles.length,
          uniqueFeeds: (activity as DigestActivity).uniqueFeeds,
          commentsReceived: (activity as DigestActivity).articles.reduce(
            (sum, article) => sum + (article.commentCount || 0),
            0
          ),
        }
      : {
          totalReads: (activity as InstanceActivity).totalReads,
          totalLikes: (activity as InstanceActivity).totalLikes,
          totalShares: (activity as InstanceActivity).totalShares,
          totalComments: (activity as InstanceActivity).totalComments,
          activeUsers: (activity as InstanceActivity).activeUsers,
          topArticleCount: (activity as InstanceActivity).topSharedArticles.length,
        }
  );

  // Create digest in database with structured data
  const digest = await prisma.digest.create({
    data: {
      userId,
      type,
      startDate,
      endDate,
      summary,
      content,
      structuredData: structuredDigest ? JSON.stringify(structuredDigest) : null,
      metadata,
      recapItems: recapItems.length > 0 ? JSON.stringify(recapItems) : null,
    },
  });

  // Create notification for the user
  await prisma.notification.create({
    data: {
      userId,
      fromUserId: userId, // System notification, use same user as sender
      type: 'digest',
      content: `Your ${type === 'personal' ? 'personal' : 'community'} digest is ready`,
    },
  });

  // Broadcast notification in real-time via Socket.io
  io.to(`user:${userId}`).emit(`notification-${userId}`, {
    type: 'digest',
    content: `Your ${type === 'personal' ? 'personal' : 'community'} digest is ready`,
    digestId: digest.id,
    createdAt: new Date().toISOString(),
    fromUser: {
      id: userId,
      username: user?.username || 'System',
    },
  });

  // Send standalone AI digest email only when the unified Sunday "On the Table"
  // email is off — when Table Digest is enabled, it already embeds the member's
  // personal digest summary + /digest link so Sunday stays one calm email.
  const { getEmailFeatureFlags } = await import('./settingsService');
  const emailFlags = await getEmailFeatureFlags();
  const shouldSendEmail =
    user.digestPreferences?.emailDigests !== false && !emailFlags.tableDigestEnabled;
  const { isEmailReady, sendDigestEmail } = await import('./emailService');
  const mailReady = await isEmailReady();
  if (emailFlags.tableDigestEnabled) {
    console.log(`📧 Skipping separate AI digest email for ${user.username} (bundled into Sunday Table email)`);
  } else if (shouldSendEmail && user.email && !mailReady) {
    // No delivery configured; generateWeeklyDigests reports the total once per run.
    unemailedDigestCount++;
  } else if (shouldSendEmail && user.email) {
    try {
      const sent = await sendDigestEmail(
        user.email,
        user.username,
        summary,
        content,
        digest.id
      );
      if (sent) {
        console.log(`📧 Digest email sent to ${user.username} (${user.email})`);
      }
    } catch (error) {
      console.error(`📧 Failed to send digest email to ${user.username}:`, error);
      // Don't throw - digest was created successfully, email is optional
    }
  }

  return digest;
}

/**
 * Generate digests for all users with preferences enabled
 */
export async function generateWeeklyDigests(): Promise<void> {
  if (!env.DIGEST_ENABLED) {
    console.log('Digests are disabled');
    return;
  }

  console.log('Starting weekly digest generation...');
  unemailedDigestCount = 0;

  // Get all active (non-suspended) users with digest preferences enabled
  const users = await prisma.user.findMany({
    where: { suspended: false },
    include: {
      digestPreferences: true,
    },
  });

  const endDate = new Date();
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - 7); // Last 7 days

  let successCount = 0;
  let skippedCount = 0;
  let errorCount = 0;

  for (const user of users) {
    // Skip if preferences exist and are disabled
    if (user.digestPreferences && !user.digestPreferences.enabled) {
      continue;
    }

    // Determine digest type (default to 'personal')
    const digestType = user.digestPreferences?.digestType || 'personal';

    try {
      const digest = await createDigest(user.id, startDate, endDate, digestType as 'personal' | 'instance');
      if (digest) {
        successCount++;
        console.log(`✓ Generated ${digestType} digest for user ${user.username}`);
      } else {
        skippedCount++;
      }
    } catch (error) {
      errorCount++;
      console.error(`✗ Failed to generate digest for user ${user.username}:`, error);
    }
  }

  console.log(`Digest generation complete: ${successCount} succeeded, ${skippedCount} skipped (quiet week), ${errorCount} failed`);
  if (!env.RESEND_API_KEY && unemailedDigestCount > 0) {
    console.log(`Email delivery disabled (no RESEND_API_KEY); ${unemailedDigestCount} digests not emailed`);
  }
}
