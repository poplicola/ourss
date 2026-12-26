# Analytics Documentation

## Overview

ourss uses a principled approach to analytics: we track only what's necessary to understand instance health and improve the product. We're transparent about what we collect and why.

## What We Track (And Why)

### 1. **Umami Web Analytics** (Optional)

[Umami](https://umami.is/) is a privacy-focused, GDPR-compliant analytics tool that runs on your server.

**What Umami tracks**:
- **Page views**: Which pages are visited (Dashboard, Articles, Digests, Settings, etc.)
- **Feature usage events**: Optional button events configured by the operator
- **Referrers**: Where traffic comes from (direct, search engines, other sites)
- **Device types**: Desktop, mobile, or tablet
- **Geographic location**: Country-level only (not city or precise location)
- **Browser and OS**: For compatibility testing

**What Umami does NOT track**:
- ❌ Individual user sessions or journeys
- ❌ IP addresses (anonymized immediately upon collection)
- ❌ Cookies or persistent identifiers
- ❌ Personal information
- ❌ Reading habits (what articles you read)
- ❌ Form inputs or search queries
- ❌ Mouse movements or scroll depth

**How it works**:
- Lightweight JavaScript snippet (< 2KB)
- Runs on your server (no data sent to third parties)
- Respects Do Not Track browser headers
- No cookies required
- GDPR, CCPA, and PECR compliant

**Opt-out**:
- Enable "Do Not Track" in browser settings
- Use an ad blocker (Umami is often blocked)
- Instance admins can disable entirely

### 2. **Database Metrics** (Always collected)

We track aggregate metrics in your database to power features:

**Instance Health**:
- Total users
- Active users (7-day and 30-day)
- Total feeds
- Broken feeds (fetch errors)
- Total articles

**Engagement Metrics**:
- Total shares, comments, likes
- Weekly share/comment/like counts
- Public vs. private shares

**Content Metrics**:
- Popular feeds (by subscriber count)
- Weak signals (feeds with 1-3 subscribers)
- Articles added per week
- Broken feeds list

**User Habits**:
- Digests generated
- Average articles per user
- Average feeds per user

**Growth Metrics**:
- New users per week/month
- New feeds per week
- 7-day retention rate

**Why we track these**:
- **Instance admins**: Understand community health
- **AI digests**: Generate personalized summaries
- **Weak signals**: Discover hidden gem feeds
- **System health**: Identify broken feeds

**Privacy**: These are **aggregate metrics only**. We don't track which specific user read which specific article.

### 3. **Personal Reading Data** (Private to you)

Your account stores:
- Feeds you subscribe to
- Articles you've read (for unread tracking)
- Articles you've liked
- Your shares, comments, and notes

**Who can see this**:
- **You**: Always
- **Your followers**: Only shares you mark as non-private
- **Everyone**: Only shares you mark as public
- **Instance admin**: Has database access (can technically see everything)

**Used for**:
- Weekly AI digest generation
- Monthly/yearly reading reports
- Unread article tracking
- Personal insights

**Not used for**:
- Advertising or targeting
- Selling to third parties
- Building profiles for other users
- Training commercial AI models

## How Analytics Data Is Used

### For Instance Admins

Admins can access analytics to:

1. **Monitor instance health**:
   - How many active users?
   - Are feeds fetching successfully?
   - Is anyone using new features?

2. **Understand usage patterns**:
   - Peak usage times (for server maintenance)
   - Popular features (where to focus development)
   - Broken features (high error rates)

3. **Plan resources**:
   - Storage needs (articles growing too fast?)
   - Bandwidth usage
   - Database optimization

**Admin dashboard**: `/admin` (admin users only)

**API access**: `/api/admin/analytics/insights` (JSON)

### For Claude Code (AI Assistant)

Claude Code can access **aggregate metrics only** via API:
- `/api/admin/analytics/insights` - Full metrics JSON
- `/api/admin/analytics/narrative` - AI-generated summary

**Use cases**:
- "How is the instance doing?" → Claude generates health report
- "What feeds are broken?" → Claude lists broken feeds with suggestions
- "What are users engaging with?" → Claude identifies popular content

**Privacy**: Claude Code sees the same aggregate data as admins. It does NOT see individual user activity.

### For Users (You)

You can access your own data via:
- **Weekly digest**: AI summary of your reading
- **Reading reports** (planned): Monthly/yearly retrospectives
- **Personal insights** (planned): Your reading patterns

**Control**: You can disable AI features in Settings → Digest Preferences.

## Data Retention

| Data Type | Retention Period | Deletion Method |
|-----------|------------------|-----------------|
| **Umami analytics** | 365 days | Automatic (configurable) |
| **Database metrics** | Indefinite | Aggregated (no individual data) |
| **Personal reading data** | Until you delete account | Manual (Settings → Delete Account) |
| **AI digest summaries** | Indefinite | Deleted with account |
| **Email logs** (Resend) | 30 days | Automatic (Resend policy) |

## Analytics API Reference

### Endpoints

#### `GET /api/admin/analytics/insights`

Returns comprehensive analytics data.

**Authentication**: Admin users only

**Response**:
```json
{
  "umami": {
    "pageviews": 1234,
    "uniqueVisitors": 456,
    "averageVisitTime": 180,
    "bounceRate": 45,
    "topPages": [
      { "path": "/", "views": 500 },
      { "path": "/articles", "views": 300 }
    ],
    "topEvents": [
      { "event": "share_created", "count": 45 },
      { "event": "feed_subscribed", "count": 32 }
    ]
  },
  "instance": {
    "totalUsers": 42,
    "activeUsers7d": 28,
    "activeUsers30d": 35,
    "totalFeeds": 156,
    "brokenFeeds": 3,
    "totalArticles": 4521,
    "articlesLastWeek": 234
  },
  "engagement": {
    "totalShares": 89,
    "sharesLastWeek": 12,
    "totalComments": 145,
    "commentsLastWeek": 18,
    "totalLikes": 567,
    "likesLastWeek": 45,
    "publicShares": 23
  },
  "content": {
    "popularFeeds": [...],
    "weakSignals": [...],
    "brokenFeeds": [...]
  },
  "habits": {
    "digestsGenerated": 156,
    "digestsLastMonth": 42,
    "pdfExports": 12,
    "averageArticlesPerUser": 107,
    "averageFeedsPerUser": 8
  },
  "growth": {
    "newUsersLastWeek": 3,
    "newUsersLastMonth": 12,
    "newFeedsLastWeek": 8,
    "retentionRate7d": 67
  }
}
```

#### `GET /api/admin/analytics/narrative`

Returns AI-generated narrative summary of analytics.

**Authentication**: Admin users only

**Response**:
```json
{
  "narrative": "**Instance Health**: 42 total users, 28 active in the last 7 days (67% activity rate).\n\n**Engagement**: 12 shares and 18 comments this week. Community is actively discussing content...",
  "insights": { /* same as /insights endpoint */ }
}
```

## Event Tracking

If using Umami, we track these custom events:

| Event Name | Triggered When | Data Sent |
|------------|---------------|-----------|
| `feed_subscribed` | User subscribes to a feed | None (just event name) |
| `feed_unsubscribed` | User unsubscribes from a feed | None |
| `share_created` | User shares an article | None |
| `comment_created` | User comments on article | None |
| `article_liked` | User likes an article | None |
| `pdf_exported` | User exports articles to PDF | None |
| `digest_generated` | AI digest is created | None |
| `invite_created` | User creates invite code | None |
| `folder_created` | User creates a folder | None |

**Important**: Events contain NO personal data, just counts.

## Privacy Guarantees

### What We Guarantee

✅ **No individual tracking**: We never track which specific user did what (except in your own private data)

✅ **No third-party analytics**: No Google Analytics, Facebook Pixel, or similar services

✅ **No cookies for tracking**: Only essential authentication cookies

✅ **Respect DNT**: Do Not Track headers are honored

✅ **Data ownership**: All data stays on your server

✅ **Export anytime**: Download all your data as OPML, JSON, or PDF

✅ **Delete anytime**: Remove your account and all data

### What We Can't Guarantee

⚠️ **Instance admin access**: Admins have database access and can theoretically see your data

⚠️ **Server security**: Instance admins are responsible for securing servers

⚠️ **Backups**: Admins control backup policies and retention

## For Instance Admins

### Disabling Analytics

To run ourss without any analytics:

1. **Don't start Umami**: Remove from docker-compose or don't set env vars
2. **Remove tracking script**: Delete Umami snippet from `frontend/index.html`
3. **Disable AI digests** (optional): Set `DIGEST_ENABLED=false` in `.env`

Database metrics will still be collected (needed for features), but no web analytics.

### Customizing Retention

Edit Umami retention period:

```sql
-- Set 90-day retention
UPDATE website SET retention = 90 WHERE website_id = 'your-website-id';

-- Or 1-year for GDPR compliance
UPDATE website SET retention = 365 WHERE website_id = 'your-website-id';
```

### Accessing Analytics

**Umami dashboard**:
```
http://localhost:3001  (development)
https://analytics.yourinstance.com  (production)
```

**API programmatically**:
```bash
# Get analytics insights
curl -H "Authorization: Bearer <admin-jwt>" \
  https://yourinstance.com/api/admin/analytics/insights

# Get narrative summary
curl -H "Authorization: Bearer <admin-jwt>" \
  https://yourinstance.com/api/admin/analytics/narrative
```

## Compliance

### GDPR (EU)

ourss's analytics approach is GDPR-compliant:
- ✅ No cookies (except essential auth)
- ✅ No personal data in analytics
- ✅ Respects Do Not Track
- ✅ Data processed on your server
- ✅ Users can export and delete data

**Legal basis**: Legitimate interest (instance operation)

### CCPA (California)

- ✅ No selling of personal information
- ✅ Right to know: Documented in privacy policy
- ✅ Right to delete: Account deletion
- ✅ Right to opt-out: DNT respected

### PECR (UK)

- ✅ No cookies for analytics (Umami is cookieless)
- ✅ Essential cookies only (authentication)
- ✅ No cookie banner required

## Transparency Report

Instance admins should publish transparency reports showing:
- Number of users
- Active user percentage
- Uptime
- Data breach incidents (if any)
- Government requests (if any)

**Recommendation**: Post yearly in instance README or /about page.

## Further Reading

- [Umami Documentation](https://umami.is/docs)
- [GDPR Compliance Guide](https://gdpr.eu/)
- [Analytics Without Surveillance](https://plausible.io/blog/google-analytics-illegal)
- [ourss Philosophy](./philosophy.md)
- [ourss Privacy Policy](./privacy.md)

---

**Questions about analytics?**

- Check [Umami Setup Guide](./admin/umami-setup.md)
- Open a GitHub issue
- Contact your instance admin
