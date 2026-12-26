import crypto from 'node:crypto';
import JSZip from 'jszip';
import sanitizeHtml from 'sanitize-html';
import { prisma } from '../config/database';
import { callLlm, LlmModel } from './llmService';

const MAX_EXPORT_ARTICLES = 50;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

/**
 * Sanitize article HTML for EPUB generation: strips <img> and any resource-fetching tags
 * so epub-gen-memory cannot perform file:// reads or unguarded SSRF fetches.
 */
function sanitizeForEpub(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      'p', 'br', 'b', 'i', 'em', 'strong', 'a', 'ul', 'ol', 'li',
      'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code',
      'hr', 'span', 'div', 'figure', 'figcaption', 'table', 'thead',
      'tbody', 'tr', 'th', 'td', 'sub', 'sup', 'dl', 'dt', 'dd',
    ],
    allowedAttributes: {
      a: ['href', 'title'],
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    disallowedTagsMode: 'discard',
  });
}

interface Article {
  id: string;
  title: string;
  content: string;
  url: string;
  author: string | null;
  publishedAt: Date | null;
  feed: {
    title: string;
    siteUrl: string | null;
  };
}

interface CategorizedArticle extends Article {
  category: string;
}

interface ExportOptions {
  includeLiked?: boolean;
  includeDigest?: boolean;
  includeShared?: boolean;
  digestId?: string;
  articleIds?: string[];
  days?: number;
}

const CATEGORIES = [
  'Technology',
  'News & Politics',
  'Science',
  'Culture & Arts',
  'Business',
  'Health & Wellness',
  'Sports',
  'Entertainment',
  'Education',
  'Other'
];

/**
 * Categorize articles using Claude (headless)
 */
async function categorizeArticles(articles: Article[]): Promise<CategorizedArticle[]> {
  const categorized: CategorizedArticle[] = [];
  const systemPrompt = `You categorize articles into exactly ONE of these categories: ${CATEGORIES.join(', ')}. Respond with only the category name, nothing else.`;

  for (const article of articles) {
    try {
      const prompt = `Title: ${article.title}
Source: ${article.feed.title}
Excerpt: ${article.content.substring(0, 500)}

Category:`;

      const raw = await callLlm({
        model: LlmModel.Recap,
        systemPrompt,
        prompt,
        timeoutMs: 30_000,
      });
      const category = raw.trim();
      categorized.push({
        ...article,
        category: CATEGORIES.includes(category) ? category : 'Other',
      });
    } catch (error) {
      console.error(`Failed to categorize article ${article.id}:`, error);
      categorized.push({
        ...article,
        category: 'Other',
      });
    }
  }

  return categorized;
}

/**
 * Generate EPUB chapters from categorized articles
 */
function generateChapters(categorizedArticles: CategorizedArticle[]) {
  // Group articles by category
  const articlesByCategory: { [category: string]: CategorizedArticle[] } = {};

  categorizedArticles.forEach(article => {
    if (!articlesByCategory[article.category]) {
      articlesByCategory[article.category] = [];
    }
    articlesByCategory[article.category].push(article);
  });

  // Sort categories
  const sortedCategories = Object.keys(articlesByCategory).sort();

  // Create chapters (one per category)
  const chapters = sortedCategories.map(category => {
    const articles = articlesByCategory[category];

    // Build chapter content (all metadata HTML-escaped; content sanitized without remote image fetches)
    let chapterContent = `<h1>${escapeHtml(category)}</h1>`;

    articles.forEach(article => {
      const publishDate = article.publishedAt
        ? new Date(article.publishedAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
        : 'Date unknown';
      const safeUrl = safeHttpUrl(article.url);

      chapterContent += `
        <div class="article">
          <h2>${escapeHtml(article.title)}</h2>
          <p class="meta">
            <strong>${escapeHtml(article.feed.title)}</strong>
            ${article.author ? `• by ${escapeHtml(article.author)}` : ''}
            • ${escapeHtml(publishDate)}
          </p>
          <div class="content">
            ${sanitizeForEpub(article.content)}
          </div>
          ${safeUrl ? `<p class="link"><a href="${escapeHtml(safeUrl)}">Read original article</a></p>` : ''}
          <hr />
        </div>
      `;
    });

    return {
      title: `${category} (${articles.length} article${articles.length !== 1 ? 's' : ''})`,
      data: chapterContent
    };
  });

  return chapters;
}

const EPUB_CSS = `
body {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: 1.1em;
  line-height: 1.6;
  color: #333;
}
h1 {
  font-size: 2em;
  margin-top: 1em;
  margin-bottom: 0.5em;
  color: #000;
  page-break-before: always;
}
h2 {
  font-size: 1.5em;
  margin-top: 1em;
  margin-bottom: 0.5em;
  color: #222;
}
.meta {
  font-size: 0.9em;
  color: #666;
  margin-bottom: 1em;
}
.content {
  margin: 1em 0;
}
.link {
  font-size: 0.9em;
  margin-top: 1em;
  color: #0066cc;
}
.link a {
  color: #0066cc;
  text-decoration: none;
}
hr {
  border: none;
  border-top: 1px solid #ddd;
  margin: 2em 0;
}
.article {
  page-break-inside: avoid;
}
`.trim();

/**
 * Convert sanitized HTML fragments into well-formed XHTML void tags for EPUB3 readers.
 */
function toXhtmlFragment(html: string): string {
  return html
    .replace(/<(br|hr)(\s[^>]*)?(?<!\/)>/gi, '<$1$2 />')
    .replace(/&nbsp;/gi, '&#160;');
}

/**
 * Package sanitized chapters into a standards-compliant EPUB3 archive (with EPUB2 NCX fallback)
 * entirely in memory without fetching any remote resources.
 */
export async function buildEpubBuffer(options: {
  title: string;
  author: string;
  publisher: string;
  description: string;
  chapters: Array<{ title: string; data: string }>;
}): Promise<Buffer> {
  const bookId = `urn:uuid:${crypto.randomUUID()}`;
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const zip = new JSZip();

  // EPUB specification requires mimetype to be the first entry, stored uncompressed.
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  zip.file('OEBPS/style.css', EPUB_CSS);

  const manifestItems: string[] = [
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '<item id="css" href="style.css" media-type="text/css"/>',
  ];
  const spineItems: string[] = [];
  const navEntries: string[] = [];
  const ncxPoints: string[] = [];

  options.chapters.forEach((chapter, idx) => {
    const num = idx + 1;
    const id = `chapter-${num}`;
    const filename = `${id}.xhtml`;
    const safeTitle = escapeHtml(chapter.title);

    manifestItems.push(`<item id="${id}" href="${filename}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
    navEntries.push(`      <li><a href="${filename}">${safeTitle}</a></li>`);
    ncxPoints.push(`    <navPoint id="navPoint-${num}" playOrder="${num}">
      <navLabel><text>${safeTitle}</text></navLabel>
      <content src="${filename}"/>
    </navPoint>`);

    zip.file(
      `OEBPS/${filename}`,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en" lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>${safeTitle}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
${toXhtmlFragment(chapter.data)}
</body>
</html>`
    );
  });

  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeHtml(options.title)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
${navEntries.join('\n')}
    </ol>
  </nav>
</body>
</html>`
  );

  zip.file(
    'OEBPS/toc.ncx',
    `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeHtml(bookId)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeHtml(options.title)}</text></docTitle>
  <navMap>
${ncxPoints.join('\n')}
  </navMap>
</ncx>`
  );

  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="en">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">${escapeHtml(bookId)}</dc:identifier>
    <dc:title>${escapeHtml(options.title)}</dc:title>
    <dc:creator>${escapeHtml(options.author)}</dc:creator>
    <dc:publisher>${escapeHtml(options.publisher)}</dc:publisher>
    <dc:description>${escapeHtml(options.description)}</dc:description>
    <dc:language>en</dc:language>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    ${manifestItems.join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spineItems.join('\n    ')}
  </spine>
</package>`
  );

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

/**
 * Generate EPUB from selected articles
 */
export async function generateEpub(
  userId: string,
  options: ExportOptions
): Promise<Buffer> {
  const dateThreshold = options.days
    ? new Date(Date.now() - options.days * 24 * 60 * 60 * 1000)
    : new Date(0); // All time

  let articles: Article[] = [];

  // Fetch liked articles
  if (options.includeLiked) {
    const likedArticles = await prisma.article.findMany({
      where: {
        likes: {
          some: {
            userId: userId,
            likedAt: {
              gte: dateThreshold
            }
          }
        }
      },
      include: {
        feed: {
          select: {
            title: true,
            siteUrl: true
          }
        }
      },
      orderBy: {
        publishedAt: 'desc'
      }
    });
    articles.push(...likedArticles);
  }

  // Fetch digest articles
  if (options.includeDigest) {
    let digestId = options.digestId;

    if (!digestId) {
      // Get the most recent digest if no specific digest ID provided
      const latestDigest = await prisma.digest.findFirst({
        where: { userId: userId },
        orderBy: { createdAt: 'desc' }
      });
      digestId = latestDigest?.id;
    }

    if (digestId) {
      const digest = await prisma.digest.findFirst({
        where: { id: digestId, userId }
      });

      if (digest && digest.structuredData) {
        try {
          const structuredData = JSON.parse(digest.structuredData);
          const digestArticleIds = new Set<string>();

          // Extract article IDs from current StructuredDigest sections format
          if (Array.isArray(structuredData.sections)) {
            for (const section of structuredData.sections) {
              if (section?.type === 'highlights' && Array.isArray(section.articles)) {
                for (const article of section.articles) {
                  const id = article?.articleId || article?.id;
                  if (typeof id === 'string') digestArticleIds.add(id);
                }
              }
            }
          }
          // Legacy fallback for older digests stored with categories
          Object.values(structuredData.categories || {}).forEach((category: any) => {
            category.articles?.forEach((article: any) => {
              if (article.id) digestArticleIds.add(article.id);
            });
          });

          const digestArticles = await prisma.article.findMany({
            where: {
              id: {
                in: Array.from(digestArticleIds)
              }
            },
            include: {
              feed: {
                select: {
                  title: true,
                  siteUrl: true
                }
              }
            }
          });

          articles.push(...digestArticles);
        } catch (error) {
          console.error('Failed to parse digest structured data:', error);
        }
      }
    }
  }

  // Fetch shared articles
  if (options.includeShared) {
    const sharedArticles = await prisma.article.findMany({
      where: {
        shares: {
          some: {
            userId: userId,
            createdAt: {
              gte: dateThreshold
            }
          }
        }
      },
      include: {
        feed: {
          select: {
            title: true,
            siteUrl: true
          }
        }
      },
      orderBy: {
        publishedAt: 'desc'
      }
    });
    articles.push(...sharedArticles);
  }

  // Fetch custom selected articles (scoped to articles the user can access)
  if (options.articleIds && options.articleIds.length > 0) {
    const requestedIds = options.articleIds.slice(0, MAX_EXPORT_ARTICLES);
    const subs = await prisma.subscription.findMany({
      where: { userId },
      select: { feedId: true },
    });
    const subscribedFeedIds = subs.map(s => s.feedId);
    const customArticles = await prisma.article.findMany({
      where: {
        id: { in: requestedIds },
        OR: [
          { feedId: { in: subscribedFeedIds } },
          { likes: { some: { userId } } },
          { shares: { some: { userId } } },
        ],
      },
      include: {
        feed: {
          select: {
            title: true,
            siteUrl: true
          }
        }
      },
      take: MAX_EXPORT_ARTICLES,
    });
    articles.push(...customArticles);
  }

  // Remove duplicates and cap total export size to bound LLM & memory usage
  const uniqueArticles = Array.from(
    new Map(articles.map(article => [article.id, article])).values()
  ).slice(0, MAX_EXPORT_ARTICLES);

  if (uniqueArticles.length === 0) {
    throw new Error('No articles selected for export');
  }

  console.log(`Generating EPUB with ${uniqueArticles.length} articles`);

  // Categorize articles
  const categorizedArticles = await categorizeArticles(uniqueArticles);

  // Generate chapters
  const chapters = generateChapters(categorizedArticles);

  const exportDate = new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  // Build EPUB in memory
  return buildEpubBuffer({
    title: `My Reading Digest - ${exportDate}`,
    author: 'ourss',
    publisher: 'ourss',
    description: `Collection of ${uniqueArticles.length} articles exported from ourss`,
    chapters,
  });
}
