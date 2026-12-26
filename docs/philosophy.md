# ourss Philosophy: Principled Engagement

## Our Approach

ourss is built on the belief that technology should serve users, not manipulate them. We reject the surveillance capitalism model of modern social media in favor of a slower, more intentional approach to consuming and sharing content.

## Core Principles

### 1. **Respect User Attention**

Your time and attention are valuable. We design features that add value, not demand it.

**What we do:**
- Weekly digests delivered on a predictable schedule
- Async social engagement (not real-time pressure)
- Optional email delivery (you choose how to consume)
- Calm, unobtrusive notifications

**What we avoid:**
- Infinite scroll and algorithmic feeds
- "You haven't checked in today!" notifications
- Vanity metrics that create FOMO
- Addictive patterns designed to maximize engagement

### 2. **Privacy by Default**

We track only what's necessary to provide value, and we're transparent about it.

**What we track:**
- Aggregate, anonymous analytics via Umami (page views, feature usage)
- Your own reading data (to power personal insights and digests)
- Social interactions (shares, comments, likes - visible to you and your network)

**What we DON'T track:**
- Individual browsing sessions
- Click-through rates or "engagement metrics"
- Reading speed or time-on-page
- Anything we'd be uncomfortable explaining to you

**Your data belongs to you:**
- Export everything as OPML, EPUB, or JSON
- Delete your account and all data anytime
- No third-party analytics (Google, Facebook, etc.)
- Self-hosted means no external data sharing

### 3. **Thoughtful, Not Addictive**

We want to help you develop healthy reading habits, not create dependency.

**Features designed for mindfulness:**
- **Weekly digests**: AI-generated summaries of your reading, delivered Sundays
- **Reading reports**: Monthly/yearly retrospectives on what you've read
- **Weak signals**: Discover hidden gem feeds before they're popular
- **Folder organization**: Intentional curation, not algorithmic sorting

**What you won't find:**
- Streak counters that guilt you into daily use
- Badges or achievements for completing arbitrary tasks
- Algorithmic recommendations optimized for engagement
- Notifications that demand immediate attention

### 4. **Social Without Being "Social Media"**

We embrace the social aspects of reading and discussion without the toxicity.

**Our social features:**
- **Shares**: Recommend articles to your network with context (notes)
- **Comments**: Discuss articles in threaded conversations
- **Follows**: See what interesting people are reading
- **Public shares**: Opt-in to sharing with the world via RSS

**What makes us different:**
- No likes on comments (no popularity contests)
- No retweet/amplification mechanics
- Follower counts are visible but not emphasized
- Social activity bundled in digests, not pushed real-time
- You can turn off social features entirely

### 5. **Slower by Design**

We're inspired by the [Slow Web](https://jackcheng.com/the-slow-web/) movement and tools like Basecamp.

**How we embrace slowness:**
- **Weekly cadence**: Digests come once a week, not constantly
- **Async everything**: No pressure to respond immediately
- **Intentional discovery**: Curated starter packs, not algorithmic feeds
- **Email delivery**: Read on your own time, not when we demand it

**Why this matters:**
- Reduces anxiety and FOMO
- Encourages deeper reading and reflection
- Respects that you have a life outside this app
- Fights the attention economy's race to the bottom

### 6. **Transparent & Open**

We explain what we're doing and why.

**Our commitments:**
- Open roadmap: See what we're building and why
- Documented analytics: Exactly what we track and how
- Privacy policy in plain English
- Open source (when ready): Code you can audit
- Admin control: Instance owners can disable features

## Inspiration

ourss draws inspiration from:

- **[Basecamp](https://basecamp.com/)** & **37signals** - Calm, focused software that respects users
- **[Dense Discovery](https://www.densediscovery.com/)** - Thoughtful weekly newsletter format
- **[Are.na](https://www.are.na/)** - Intentional curation and discovery
- **[Pinboard](https://pinboard.in/)** - Simple, fast, privacy-focused
- **[The Slow Web](https://jackcheng.com/the-slow-web/)** - Jack Cheng's manifesto on timely vs. timeless content
- **Google Reader** - The gold standard for RSS (RIP)
- **[Tim Berners-Lee](https://www.w3.org/People/Berners-Lee/)** - Inventor of the web, advocate for data ownership

## What This Means in Practice

### Analytics

We use **Umami**, a privacy-focused, GDPR-compliant analytics tool that:
- Doesn't use cookies
- Doesn't track individuals
- Respects Do Not Track headers
- Stores all data on your server

You can see exactly what we track in our [Analytics Documentation](./admin/umami-setup.md).

### AI & Automation

We use AI (OpenAI GPT-4) to enhance your experience, not manipulate it:

**Good uses of AI:**
- Generating personalized weekly digest summaries
- Identifying themes and patterns in your reading
- Discovering niche feeds that match your interests
- Creating thoughtful monthly/yearly reading reports

**What we DON'T do with AI:**
- Optimize for engagement or time-on-site
- Generate clickbait headlines
- Predict what will addict you
- Sell your data to train models

### Notifications

We notify you about things that matter, not things that maximize our metrics.

**You'll get notified about:**
- Someone mentioned you in a share or comment
- Your weekly digest is ready
- Someone commented on an article you shared

**You won't get notified about:**
- "X people liked this article"
- "You haven't read anything today"
- "Trending now in your network"
- Generic engagement bait

**You control everything:**
- Turn off all notifications
- Bundle social notifications into daily/weekly digests
- Choose email delivery vs. web-only
- No notifications during quiet hours (coming soon)

## For Instance Admins

If you're running your own ourss instance, you have full control:

- **Disable analytics entirely**: Remove Umami, run without tracking
- **Turn off AI features**: Digests become manual, no AI summaries
- **Disable social features**: Run as single-user or private communities
- **Email vs. web-only**: Choose whether to implement email delivery
- **Custom policies**: Add your own philosophy and rules

## For Developers

If you're contributing to ourss, please keep these principles in mind:

**Before adding a feature, ask:**
1. Does this respect user time and attention?
2. Is this addictive, or is it helpful?
3. Would I want this feature if I were the user?
4. Can we make this opt-in rather than default?
5. Are we transparent about what this does?

**Red flags:**
- "This will increase engagement"
- "Users will spend more time on the platform"
- "This creates FOMO"
- "We can track X to optimize Y"
- "Other apps do this, so we should too"

**Green lights:**
- "This helps users understand their habits"
- "This surfaces value they'd otherwise miss"
- "This gives users more control"
- "This makes the experience calmer"
- "This is transparent and opt-in"

## Measuring Success

Traditional tech companies measure:
- Daily Active Users (DAU)
- Time on site
- Engagement rate
- Growth rate

We measure:
- User satisfaction (surveys, not metrics)
- Feature usefulness (qualitative feedback)
- Instance health (uptime, performance)
- Community health (respectful interactions)

**We explicitly do NOT optimize for:**
- Maximizing time on site
- Increasing notification frequency
- Growing the user base at all costs
- Extracting value from user data

## The Long Game

We're playing the long game. We'd rather have:
- 100 happy users who stick around for years
- Than 10,000 users who churn in a month

This means:
- Sustainable growth, not hockey-stick curves
- Thoughtful features, not rushed releases
- Happy users, not addicted users
- Long-term value, not short-term metrics

## Further Reading

- [The Slow Web](https://jackcheng.com/the-slow-web/) - Jack Cheng
- [It Doesn't Have to Be Crazy at Work](https://basecamp.com/books/calm) - Basecamp
- [The Attention Merchants](https://www.timwu.org/the-attention-merchants/) - Tim Wu
- [How to Do Nothing](https://www.penguinrandomhouse.com/books/600671/how-to-do-nothing-by-jenny-odell/) - Jenny Odell
- [Solid Project](https://solidproject.org/) - Tim Berners-Lee's vision for data ownership

---

**Questions or concerns about our philosophy?**

Open an issue on GitHub or email us at [email]. We're always open to feedback and discussion.
