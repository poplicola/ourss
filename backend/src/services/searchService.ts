import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { excludedUsers } from './moderationService';
import {
  parseRichQuery,
  buildSafeFtsTerm,
  ParsedRichQuery,
  QueryExpr,
  FilterNode,
} from '../utils/queryParser';
import { stripHtmlToText } from './discoveryService';

const HL_START = '[[OURSS_HL_S]]';
const HL_END = '[[OURSS_HL_E]]';

interface FtsRow {
  articleId: string;
  rank: number;
  rawSnippet: string | null;
}

export interface SearchArticleResult {
  id: string;
  feedId: string;
  guid: string;
  title: string;
  content: string;
  excerpt: string | null;
  author: string | null;
  url: string;
  imageUrl: string | null;
  publishedAt: Date | null;
  createdAt: Date;
  archivedAt: Date | null;
  feed: {
    id: string;
    title: string;
    siteUrl: string | null;
    imageUrl: string | null;
  };
  isRead: boolean;
  isLiked: boolean;
  _count: {
    comments: number;
    shares: number;
    likes: number;
  };
  matchSnippet: string | null;
  matchSnippetPlain: string | null;
  matchingComments: Array<{
    id: string;
    content: string;
    quote: string | null;
    createdAt: Date;
    user: {
      id: string;
      username: string;
      displayName: string | null;
      avatar: string | null;
    };
  }>;
}

export interface ArticleSearchExecutionResult {
  query: string;
  parsed: ParsedRichQuery;
  articles: SearchArticleResult[];
  hasMore: boolean;
  total: number;
  limit: number;
  offset: number;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Clean a SQLite FTS5 snippet extracted from HTML article bodies:
 * removes partial/complete HTML tags, decodes entities, and produces both
 * a tag-free plain string and a sanitized `<mark>...</mark>` highlighted excerpt.
 */
export function cleanFtsSnippet(raw: string | null | undefined): {
  highlighted: string | null;
  plain: string | null;
} {
  if (!raw) return { highlighted: null, plain: null };

  // Remove truncated tag fragments at edges and any complete HTML tags
  // (HL_START/HL_END use square brackets so they never collide with HTML tag stripping)
  let cleaned = raw
    .replace(/^[^<]*>/, ' ')
    .replace(/<[^>]*$/, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replaceAll(HL_START, '\u0001')
    .replaceAll(HL_END, '\u0002')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#8217;|&rsquo;/gi, '’')
    .replace(/&#8216;|&lsquo;/gi, '‘')
    .replace(/&#8220;|&ldquo;/gi, '“')
    .replace(/&#8221;|&rdquo;/gi, '”')
    .replace(/&#8212;|&mdash;/gi, '—')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return { highlighted: null, plain: null };

  const plain = cleaned.replaceAll('\u0001', '').replaceAll('\u0002', '').trim();
  const highlighted = escapeHtml(cleaned)
    .replaceAll('\u0001', '<mark>')
    .replaceAll('\u0002', '</mark>');

  return { highlighted, plain };
}

/**
 * Run a safe FTS5 MATCH query against `articles_fts`.
 * Always uses parameterized SQL and catches syntax/missing-table errors gracefully.
 */
export async function queryArticlesFts(
  ftsMatch: string,
  maxRows = -1,
  access?: Pick<CompileContext, 'userId' | 'excluded'>
): Promise<FtsRow[]> {
  if (!ftsMatch || !ftsMatch.trim()) return [];
  try {
    // Match accessWhere before ranking. SQLite LIMIT -1 keeps the complete
    // match set for compound filters, exact totals and subsequent pages.
    const visible = access?.excluded.length
      ? Prisma.sql`AND userId NOT IN (${Prisma.join(access.excluded)})`
      : Prisma.empty;
    const scope = access ? Prisma.sql`AND (
      EXISTS (SELECT 1 FROM subscriptions WHERE feedId = a.feedId AND userId = ${access.userId})
      OR EXISTS (SELECT 1 FROM shares WHERE articleId = a.id ${visible})
      OR EXISTS (SELECT 1 FROM comments WHERE articleId = a.id ${visible})
    )` : Prisma.empty;
    const rows = await prisma.$queryRaw<FtsRow[]>`
      SELECT
        a.id AS articleId,
        bm25(articles_fts) AS rank,
        snippet(articles_fts, -1, ${HL_START}, ${HL_END}, '…', 24) AS rawSnippet
      FROM articles_fts
      JOIN articles a ON a.rowid = articles_fts.rowid
      WHERE articles_fts MATCH ${ftsMatch} ${scope}
      ORDER BY rank
      LIMIT ${maxRows}
    `;
    return rows.map(r => ({
      articleId: r.articleId,
      rank: Number(r.rank),
      rawSnippet: r.rawSnippet,
    }));
  } catch (err) {
    console.warn('FTS5 query fallback:', ftsMatch, err instanceof Error ? err.message : err);
    return [];
  }
}

interface CompileContext {
  userId: string;
  excluded: string[];
  subscriptions: Array<{
    feedId: string;
    cadence: string;
    folderId: string | null;
    title: string | null;
    feed: { id: string; title: string; siteUrl: string | null };
  }>;
  folders: Array<{ id: string; name: string }>;
  allFeeds: Array<{ id: string; title: string; siteUrl: string | null }>;
  activeUsers: Array<{ id: string; username: string; displayName: string | null }>;
  ftsCache: Map<string, string[]>;
}

const IMPOSSIBLE_WHERE: Prisma.ArticleWhereInput = { id: '__ourss_no_match__' };

async function getFtsIdsForTerm(
  ctx: CompileContext,
  value: string,
  phrase: boolean
): Promise<string[]> {
  const fts = buildSafeFtsTerm(value, phrase);
  if (!fts) return [];
  if (ctx.ftsCache.has(fts)) return ctx.ftsCache.get(fts)!;
  const rows = await queryArticlesFts(fts, -1, ctx);
  const ids = rows.map(r => r.articleId);
  ctx.ftsCache.set(fts, ids);
  return ids;
}

function matchUsersByValue(
  users: CompileContext['activeUsers'],
  rawValue: string
): string[] {
  const needle = rawValue.replace(/^@/, '').trim().toLowerCase();
  if (!needle) return [];
  const exact = users.filter(u => u.username.toLowerCase() === needle);
  if (exact.length > 0) return exact.map(u => u.id);
  return users
    .filter(
      u =>
        u.username.toLowerCase().includes(needle) ||
        (u.displayName && u.displayName.toLowerCase().includes(needle))
    )
    .map(u => u.id);
}

function compileInternalFilter(
  ctx: CompileContext,
  node: FilterNode
): Prisma.ArticleWhereInput | null {
  const val = node.value.trim();
  const lower = val.toLowerCase();
  if (!val) return null;

  let base: Prisma.ArticleWhereInput;

  switch (node.key) {
    case 'feed': {
      const matchedFeedIds = new Set<string>();
      for (const f of ctx.allFeeds) {
        if (
          f.id === val ||
          f.title.toLowerCase().includes(lower) ||
          (f.siteUrl && f.siteUrl.toLowerCase().includes(lower))
        ) {
          matchedFeedIds.add(f.id);
        }
      }
      for (const s of ctx.subscriptions) {
        if (s.title && s.title.toLowerCase().includes(lower)) {
          matchedFeedIds.add(s.feedId);
        }
      }
      base =
        matchedFeedIds.size > 0
          ? { feedId: { in: Array.from(matchedFeedIds) } }
          : IMPOSSIBLE_WHERE;
      break;
    }

    case 'person': {
      const userIds = matchUsersByValue(ctx.activeUsers, val);
      if (userIds.length === 0) {
        base = IMPOSSIBLE_WHERE;
      } else {
        base = {
          OR: [
            { comments: { some: { userId: { in: userIds } } } },
            { shares: { some: { userId: { in: userIds } } } },
            { likes: { some: { userId: { in: userIds } } } },
          ],
        };
      }
      break;
    }

    case 'from': {
      const userIds = matchUsersByValue(ctx.activeUsers, val);
      const clauses: Prisma.ArticleWhereInput[] = [];
      if (userIds.length > 0) {
        clauses.push(
          { comments: { some: { userId: { in: userIds } } } },
          { shares: { some: { userId: { in: userIds } } } },
          { likes: { some: { userId: { in: userIds } } } }
        );
      }
      clauses.push({ author: { contains: val } });
      // Also allow feed title match when no user matched
      if (userIds.length === 0) {
        const matchedFeedIds = ctx.allFeeds
          .filter(f => f.title.toLowerCase().includes(lower))
          .map(f => f.id);
        if (matchedFeedIds.length > 0) {
          clauses.push({ feedId: { in: matchedFeedIds } });
        }
      }
      base = clauses.length === 1 ? clauses[0] : { OR: clauses };
      break;
    }

    case 'author': {
      base = { author: { contains: val } };
      break;
    }

    case 'folder': {
      const folderIds = ctx.folders
        .filter(f => f.name.toLowerCase().includes(lower))
        .map(f => f.id);
      const feedIds = ctx.subscriptions
        .filter(s => s.folderId && folderIds.includes(s.folderId))
        .map(s => s.feedId);
      base = feedIds.length > 0 ? { feedId: { in: feedIds } } : IMPOSSIBLE_WHERE;
      break;
    }

    case 'cadence': {
      const feedIds = ctx.subscriptions
        .filter(s => s.cadence.toLowerCase() === lower)
        .map(s => s.feedId);
      base = feedIds.length > 0 ? { feedId: { in: feedIds } } : IMPOSSIBLE_WHERE;
      break;
    }

    case 'has': {
      if (lower === 'comments' || lower === 'comment') {
        base = { comments: { some: { userId: { notIn: ctx.excluded } } } };
      } else if (
        lower === 'passage' ||
        lower === 'passages' ||
        lower === 'quote' ||
        lower === 'quotes'
      ) {
        base = {
          comments: {
            some: {
              userId: { notIn: ctx.excluded },
              quote: { not: null },
            },
          },
        };
      } else if (lower === 'link' || lower === 'links') {
        base = {
          comments: {
            some: {
              userId: { notIn: ctx.excluded },
              links: { not: null },
            },
          },
        };
      } else if (lower === 'share' || lower === 'shares') {
        base = { shares: { some: { userId: { notIn: ctx.excluded } } } };
      } else {
        base = IMPOSSIBLE_WHERE;
      }
      break;
    }

    case 'is': {
      if (lower === 'unread') {
        base = { readArticles: { none: { userId: ctx.userId } } };
      } else if (lower === 'read') {
        base = { readArticles: { some: { userId: ctx.userId } } };
      } else if (lower === 'liked') {
        base = { likes: { some: { userId: ctx.userId } } };
      } else {
        base = IMPOSSIBLE_WHERE;
      }
      break;
    }

    case 'in': {
      const now = Date.now();
      const day = 24 * 60 * 60 * 1000;
      if (lower === 'today') {
        base = { archivedAt: null, createdAt: { gte: new Date(now - day) } };
      } else if (lower === 'recent') {
        base = {
          archivedAt: null,
          createdAt: { gte: new Date(now - 2 * day), lt: new Date(now - day) },
        };
      } else if (lower === 'fading') {
        base = {
          archivedAt: null,
          createdAt: { gte: new Date(now - 7 * day), lt: new Date(now - 2 * day) },
        };
      } else if (lower === 'older' || lower === 'archive' || lower === 'archived') {
        base = { createdAt: { lt: new Date(now - 7 * day) } };
      } else if (lower === 'friends') {
        base = {
          OR: [
            { shares: { some: { userId: { notIn: ctx.excluded } } } },
            { comments: { some: { userId: { notIn: ctx.excluded } } } },
          ],
        };
      } else if (lower === 'liked') {
        base = { likes: { some: { userId: ctx.userId } } };
      } else if (lower === 'unread') {
        base = {
          archivedAt: null,
          readArticles: { none: { userId: ctx.userId } },
        };
      } else if (lower === 'all') {
        base = {};
      } else {
        base = IMPOSSIBLE_WHERE;
      }
      break;
    }

    default:
      return null;
  }

  return node.negated ? { NOT: base } : base;
}

async function compileExprToWhere(
  ctx: CompileContext,
  expr: QueryExpr | null
): Promise<Prisma.ArticleWhereInput | null> {
  if (!expr) return null;

  switch (expr.type) {
    case 'term': {
      const ids = await getFtsIdsForTerm(ctx, expr.value, expr.phrase);
      if (expr.negated) {
        if (ids.length === 0) {
          // Also exclude literal substring matches in title/excerpt just in case
          return {
            NOT: {
              OR: [
                { title: { contains: expr.value } },
                { excerpt: { contains: expr.value } },
              ],
            },
          };
        }
        return { NOT: { id: { in: ids } } };
      }

      const positiveClauses: Prisma.ArticleWhereInput[] = [];
      if (ids.length > 0) {
        positiveClauses.push({ id: { in: ids } });
      }
      // Also match community comments/passages containing the search term
      positiveClauses.push({
        comments: {
          some: {
            userId: { notIn: ctx.excluded },
            OR: [
              { content: { contains: expr.value } },
              { quote: { contains: expr.value } },
            ],
          },
        },
      });
      // Fallback substring check when FTS5 had 0 hits (e.g. punctuation/symbol terms)
      if (ids.length === 0) {
        positiveClauses.push(
          { title: { contains: expr.value } },
          { content: { contains: expr.value } },
          { excerpt: { contains: expr.value } }
        );
      }

      return positiveClauses.length === 1 ? positiveClauses[0] : { OR: positiveClauses };
    }

    case 'filter': {
      if (expr.kind !== 'internal') return null;
      return compileInternalFilter(ctx, expr);
    }

    case 'not': {
      const inner = await compileExprToWhere(ctx, expr.child);
      if (!inner) return null;
      return { NOT: inner };
    }

    case 'and': {
      const children = (
        await Promise.all(expr.children.map(c => compileExprToWhere(ctx, c)))
      ).filter((c): c is Prisma.ArticleWhereInput => c !== null);
      if (children.length === 0) return null;
      return children.length === 1 ? children[0] : { AND: children };
    }

    case 'or': {
      const children = (
        await Promise.all(expr.children.map(c => compileExprToWhere(ctx, c)))
      ).filter((c): c is Prisma.ArticleWhereInput => c !== null);
      if (children.length === 0) return null;
      return children.length === 1 ? children[0] : { OR: children };
    }
  }
}

/**
 * Execute a structured rich query against accessible articles using SQLite FTS5
 * + Prisma relational filtering. Used by `/api/search` and `/api/lenses/:id/articles`.
 */
export async function executeArticleSearch(
  userId: string,
  rawQuery: string,
  options: { limit?: number; offset?: number } = {}
): Promise<ArticleSearchExecutionResult> {
  const limit = Math.min(100, Math.max(1, options.limit ?? 30));
  const offset = Math.max(0, options.offset ?? 0);
  const parsed = parseRichQuery(rawQuery);

  // If the user explicitly entered ONLY discovery/outbound filters (e.g. `find:design`, `youtube:@foo`),
  // do not dump unrelated internal articles.
  const isPureDiscoveryQuery =
    parsed.discoveryFilters.length > 0 &&
    parsed.internalFilters.length === 0 &&
    parsed.terms.length === 0;

  if (isPureDiscoveryQuery) {
    return { query: parsed.raw, parsed, articles: [], hasMore: false, total: 0, limit, offset };
  }

  const [excluded, subscriptions, folders, allFeeds, activeUsers] = await Promise.all([
    excludedUsers(userId),
    prisma.subscription.findMany({
      where: { userId },
      select: {
        feedId: true,
        cadence: true,
        folderId: true,
        title: true,
        feed: { select: { id: true, title: true, siteUrl: true } },
      },
    }),
    prisma.folder.findMany({
      where: { userId },
      select: { id: true, name: true },
    }),
    prisma.feed.findMany({
      select: { id: true, title: true, siteUrl: true },
    }),
    prisma.user.findMany({
      where: { suspended: false },
      select: { id: true, username: true, displayName: true },
    }),
  ]);

  const excludedSet = new Set(excluded);
  const visibleUsers = activeUsers.filter(u => !excludedSet.has(u.id));
  const subscribedFeedIds = subscriptions.map(s => s.feedId);

  // Enforce identical article access control to canAccessArticle() in routes/articles.ts
  const accessWhere: Prisma.ArticleWhereInput = {
    OR: [
      ...(subscribedFeedIds.length > 0 ? [{ feedId: { in: subscribedFeedIds } }] : []),
      { shares: { some: { userId: { notIn: excluded } } } },
      { comments: { some: { userId: { notIn: excluded } } } },
    ],
  };

  const ctx: CompileContext = {
    userId,
    excluded,
    subscriptions,
    folders,
    allFeeds,
    activeUsers: visibleUsers,
    ftsCache: new Map<string, string[]>(),
  };

  // Run combined positive FTS5 query up front for BM25 ranking + highlighted snippets
  const rankMap = new Map<string, number>();
  const snippetMap = new Map<string, { highlighted: string | null; plain: string | null }>();

  if (parsed.ftsQuery) {
    const ftsRows = await queryArticlesFts(parsed.ftsQuery, -1, ctx);
    for (const row of ftsRows) {
      rankMap.set(row.articleId, row.rank);
      snippetMap.set(row.articleId, cleanFtsSnippet(row.rawSnippet));
    }
    // Warm cache if query was a single positive term so compileExprToWhere doesn't query twice
    if (parsed.terms.length === 1 && !parsed.terms[0].negated) {
      const singleFts = buildSafeFtsTerm(parsed.terms[0].value, parsed.terms[0].phrase);
      if (singleFts && singleFts === parsed.ftsQuery) {
        ctx.ftsCache.set(singleFts, ftsRows.map(r => r.articleId));
      }
    }
  }

  const exprWhere = await compileExprToWhere(ctx, parsed.ast);
  const finalWhere: Prisma.ArticleWhereInput = exprWhere
    ? { AND: [accessWhere, exprWhere] }
    : accessWhere;

  // Determine paginated article IDs (BM25-ranked when FTS5 matches exist, else chronological)
  let pageArticleIds: string[] = [];
  let total = 0;

  if (rankMap.size > 0) {
    const candidates = await prisma.article.findMany({
      where: finalWhere,
      select: { id: true, publishedAt: true, createdAt: true },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });
    total = candidates.length;
    candidates.sort((a, b) => {
      const rankA = rankMap.get(a.id);
      const rankB = rankMap.get(b.id);
      if (rankA !== undefined && rankB !== undefined && rankA !== rankB) {
        return rankA - rankB; // SQLite BM25: lower (more negative) = better match
      }
      if (rankA !== undefined && rankB === undefined) return -1;
      if (rankA === undefined && rankB !== undefined) return 1;
      const timeA = (a.publishedAt ?? a.createdAt).getTime();
      const timeB = (b.publishedAt ?? b.createdAt).getTime();
      return timeB - timeA;
    });
    pageArticleIds = candidates.slice(offset, offset + limit).map(c => c.id);
  } else {
    const [count, rows] = await Promise.all([
      prisma.article.count({ where: finalWhere }),
      prisma.article.findMany({
        where: finalWhere,
        select: { id: true },
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: offset,
      }),
    ]);
    total = count;
    pageArticleIds = rows.map(r => r.id);
  }

  if (pageArticleIds.length === 0) {
    return { query: parsed.raw, parsed, articles: [], hasMore: false, total, limit, offset };
  }

  const hydrated = await prisma.article.findMany({
    where: { id: { in: pageArticleIds } },
    include: {
      feed: {
        select: {
          id: true,
          title: true,
          siteUrl: true,
          imageUrl: true,
        },
      },
      readArticles: {
        where: { userId },
        select: { readAt: true },
      },
      likes: {
        where: { userId },
        select: { likedAt: true },
      },
      _count: {
        select: {
          comments: true,
          shares: true,
          likes: true,
        },
      },
      comments: {
        where: { userId: { notIn: excluded } },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              avatar: true,
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 12,
      },
    },
  });

  const byId = new Map(hydrated.map(a => [a.id, a]));
  const positiveTerms = parsed.terms.filter(t => !t.negated).map(t => t.value.toLowerCase());
  const wantsPassage = parsed.internalFilters.some(
    f => f.key === 'has' && !f.negated && ['passage', 'passages', 'quote', 'quotes'].includes(f.value.toLowerCase())
  );
  const wantsLink = parsed.internalFilters.some(
    f => f.key === 'has' && !f.negated && ['link', 'links'].includes(f.value.toLowerCase())
  );
  const personNeedles = parsed.internalFilters
    .filter(f => (f.key === 'from' || f.key === 'person') && !f.negated)
    .map(f => f.value.replace(/^@/, '').toLowerCase());

  const articles: SearchArticleResult[] = [];
  for (const id of pageArticleIds) {
    const a = byId.get(id);
    if (!a) continue;

    // Pick up to 3 most relevant comments on this article
    const scoredComments = a.comments.map(c => {
      let score = 0;
      const bodyLower = c.content.toLowerCase();
      const quoteLower = (c.quote || '').toLowerCase();
      for (const term of positiveTerms) {
        if (bodyLower.includes(term) || quoteLower.includes(term)) score += 10;
      }
      if (wantsPassage && c.quote) score += 8;
      if (wantsLink && c.links) score += 8;
      for (const p of personNeedles) {
        if (
          c.user.username.toLowerCase().includes(p) ||
          (c.user.displayName && c.user.displayName.toLowerCase().includes(p))
        ) {
          score += 12;
        }
      }
      if (c.quote) score += 1;
      return { comment: c, score };
    });

    scoredComments.sort((x, y) => y.score - x.score);
    const matchingComments = scoredComments.slice(0, 3).map(({ comment }) => ({
      id: comment.id,
      content: comment.content,
      quote: comment.quote,
      createdAt: comment.createdAt,
      user: comment.user,
    }));

    const ftsSnip = snippetMap.get(a.id);
    const fallbackPlain = (a.excerpt || stripHtmlToText(a.content)).slice(0, 240) || null;

    articles.push({
      id: a.id,
      feedId: a.feedId,
      guid: a.guid,
      title: a.title,
      content: a.content,
      excerpt: a.excerpt,
      author: a.author,
      url: a.url,
      imageUrl: a.imageUrl,
      publishedAt: a.publishedAt,
      createdAt: a.createdAt,
      archivedAt: a.archivedAt,
      feed: a.feed,
      isRead: a.readArticles.length > 0,
      isLiked: a.likes.length > 0,
      _count: a._count,
      matchSnippet: ftsSnip?.highlighted ?? (fallbackPlain ? escapeHtml(fallbackPlain) : null),
      matchSnippetPlain: ftsSnip?.plain ?? fallbackPlain,
      matchingComments,
    });
  }

  return {
    query: parsed.raw,
    parsed,
    articles,
    total,
    hasMore: offset + pageArticleIds.length < total,
    limit,
    offset,
  };
}

// ---------------------------------------------------------------------------
// Non-blocking background FTS5 backfill (newest rowids first)
// Maintains invariant: rowid in articles_fts iff rowid >= backfill_floor_rowid
// ---------------------------------------------------------------------------

const FTS_BACKFILL_BATCH_SIZE = 100;
const FTS_BACKFILL_PAUSE_MS = 150;
const FTS_BACKFILL_INITIAL_DELAY_MS = 10_000;
const FTS_BACKFILL_RETRY_MS = 1_000;

let ftsBackfillRunning = false;
let ftsBackfillStopRequested = false;
let ftsBackfillTimer: ReturnType<typeof setTimeout> | null = null;

function sleepBackfill(ms: number): Promise<void> {
  return new Promise(resolve => {
    if (ftsBackfillStopRequested) {
      resolve();
      return;
    }
    ftsBackfillTimer = setTimeout(() => {
      ftsBackfillTimer = null;
      resolve();
    }, ms);
    ftsBackfillTimer.unref?.();
  });
}

export function stopFtsBackfill(): void {
  ftsBackfillStopRequested = true;
  if (ftsBackfillTimer) {
    clearTimeout(ftsBackfillTimer);
    ftsBackfillTimer = null;
  }
}

export function startFtsBackfill(initialDelayMs = FTS_BACKFILL_INITIAL_DELAY_MS): void {
  if (ftsBackfillRunning) return;
  ftsBackfillRunning = true;
  ftsBackfillStopRequested = false;

  void (async () => {
    try {
      const initial = await prisma.$queryRawUnsafe<
        Array<{ backfill_floor_rowid: number | bigint; completed: number | bigint }>
      >('SELECT backfill_floor_rowid, completed FROM "articles_fts_meta" WHERE id = 1');

      if (!initial.length || Number(initial[0].completed) === 1 || Number(initial[0].backfill_floor_rowid) <= 0) {
        return;
      }

      if (initialDelayMs > 0) {
        await sleepBackfill(initialDelayMs);
        if (ftsBackfillStopRequested) return;
      }

      const startFloor = Number(initial[0].backfill_floor_rowid);
      let indexedBatches = 0;
      let consecutiveErrors = 0;
      const t0 = Date.now();
      console.log(`🔎 FTS5 background backfill starting (floor rowid ${startFloor} → 0, batch=${FTS_BACKFILL_BATCH_SIZE})...`);

      while (!ftsBackfillStopRequested) {
        try {
          const step = await prisma.$transaction(
            async tx => {
              // Acquire SQLite RESERVED write lock before reading the watermark
              await tx.$executeRawUnsafe(
                'UPDATE "articles_fts_meta" SET "completed" = "completed" WHERE "id" = 1'
              );
              const rows = await tx.$queryRawUnsafe<
                Array<{ backfill_floor_rowid: number | bigint; completed: number | bigint }>
              >('SELECT backfill_floor_rowid, completed FROM "articles_fts_meta" WHERE id = 1');

              if (!rows.length || Number(rows[0].completed) === 1) {
                return { done: true, nextFloor: 0 };
              }
              const floor = Number(rows[0].backfill_floor_rowid);
              if (floor <= 0) {
                await tx.$executeRawUnsafe(
                  'UPDATE "articles_fts_meta" SET "backfill_floor_rowid" = 0, "completed" = 1 WHERE "id" = 1'
                );
                return { done: true, nextFloor: 0 };
              }

              const nextFloor = Math.max(0, floor - FTS_BACKFILL_BATCH_SIZE);
              await tx.$executeRawUnsafe(
                `INSERT INTO "articles_fts"(rowid, title, excerpt, content, author)
                 SELECT rowid, title, excerpt, content, author
                 FROM "articles"
                 WHERE rowid >= ? AND rowid < ?`,
                nextFloor,
                floor
              );
              await tx.$executeRawUnsafe(
                `UPDATE "articles_fts_meta"
                 SET "backfill_floor_rowid" = ?,
                     "completed" = CASE WHEN ? <= 0 THEN 1 ELSE 0 END
                 WHERE "id" = 1`,
                nextFloor,
                nextFloor
              );
              return { done: nextFloor <= 0, nextFloor };
            },
            { maxWait: 10000, timeout: 30000 }
          );

          consecutiveErrors = 0;
          indexedBatches += 1;

          if (step.done) {
            const elapsedSec = Math.round((Date.now() - t0) / 1000);
            console.log(`✓ FTS5 background backfill complete (${elapsedSec}s)`);
            break;
          }

          if (indexedBatches % 250 === 0) {
            console.log(`🔎 FTS5 backfill progress: floor rowid ${step.nextFloor} remaining`);
          }

          await sleepBackfill(FTS_BACKFILL_PAUSE_MS);
        } catch (err) {
          consecutiveErrors += 1;
          console.warn(
            `FTS5 backfill batch warning (attempt ${consecutiveErrors}):`,
            err instanceof Error ? err.message : err
          );
          if (consecutiveErrors >= 20) {
            console.error('FTS5 background backfill stopped after 20 consecutive errors; will resume on next boot');
            break;
          }
          await sleepBackfill(FTS_BACKFILL_RETRY_MS);
        }
      }
    } catch (err) {
      // Table may not exist in legacy/mocked unit test harnesses
      console.warn('FTS5 backfill skipped:', err instanceof Error ? err.message : err);
    } finally {
      ftsBackfillRunning = false;
    }
  })();
}
