export interface StarterPackFeed {
  url: string;
  title: string;
  description: string;
}

export interface StarterPack {
  id: string;
  name: string;
  description: string;
  icon: string;
  feeds: StarterPackFeed[];
}

export const starterPacks: StarterPack[] = [
  {
    id: 'technology',
    name: 'Technology',
    description: 'Essential tech news, programming, and innovation',
    icon: '💻',
    feeds: [
      {
        url: 'https://news.ycombinator.com/rss',
        title: 'Hacker News',
        description: 'Tech news and startup discussion from Y Combinator'
      },
      {
        url: 'https://arstechnica.com/feed/',
        title: 'Ars Technica',
        description: 'In-depth tech journalism and analysis'
      },
      {
        url: 'https://www.theverge.com/rss/index.xml',
        title: 'The Verge',
        description: 'Technology, science, art, and culture'
      },
      {
        url: 'https://techcrunch.com/feed/',
        title: 'TechCrunch',
        description: 'Startup and technology news'
      },
      {
        url: 'https://stratechery.com/feed/',
        title: 'Stratechery',
        description: 'Tech strategy and business analysis by Ben Thompson'
      }
    ]
  },
  {
    id: 'news',
    name: 'News',
    description: 'Reliable sources for world news and current events',
    icon: '📰',
    feeds: [
      {
        url: 'https://feeds.npr.org/1001/rss.xml',
        title: 'NPR News',
        description: 'National and international news from NPR'
      },
      {
        url: 'https://feeds.bbci.co.uk/news/rss.xml',
        title: 'BBC News',
        description: 'Global news from the BBC'
      },
      {
        url: 'https://www.reuters.com/rssFeed/topNews',
        title: 'Reuters',
        description: 'Breaking international news'
      },
      {
        url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',
        title: 'New York Times - World',
        description: 'International news from the New York Times'
      },
      {
        url: 'https://www.theguardian.com/world/rss',
        title: 'The Guardian - World',
        description: 'World news from The Guardian'
      }
    ]
  },
  {
    id: 'science',
    name: 'Science',
    description: 'Latest discoveries and scientific research',
    icon: '🔬',
    feeds: [
      {
        url: 'https://www.nasa.gov/rss/dyn/breaking_news.rss',
        title: 'NASA Breaking News',
        description: 'Latest news from NASA'
      },
      {
        url: 'https://www.nature.com/nature.rss',
        title: 'Nature',
        description: 'Leading research journal'
      },
      {
        url: 'https://www.sciencedaily.com/rss/all.xml',
        title: 'ScienceDaily',
        description: 'Latest research news'
      },
      {
        url: 'https://www.scientificamerican.com/feed/',
        title: 'Scientific American',
        description: 'Popular science magazine'
      },
      {
        url: 'https://phys.org/rss-feed/',
        title: 'Phys.org',
        description: 'Science and technology news'
      }
    ]
  },
  {
    id: 'culture',
    name: 'Culture & Arts',
    description: 'Music, literature, and thoughtful essays',
    icon: '🎨',
    feeds: [
      {
        url: 'https://www.themarginalian.org/feed/',
        title: 'The Marginalian',
        description: 'Literature, philosophy, science, and art by Maria Popova'
      },
      {
        url: 'https://pitchfork.com/rss/reviews/albums/',
        title: 'Pitchfork - Album Reviews',
        description: 'Independent music reviews and news'
      },
      {
        url: 'https://www.newyorker.com/feed/everything',
        title: 'The New Yorker',
        description: 'Culture, politics, and commentary'
      },
      {
        url: 'https://lithub.com/feed/',
        title: 'Literary Hub',
        description: 'Book reviews and literary news'
      },
      {
        url: 'https://www.artnews.com/feed/',
        title: 'ARTnews',
        description: 'Art world news and reviews'
      }
    ]
  },
  {
    id: 'business',
    name: 'Business & Finance',
    description: 'Markets, economics, and business news',
    icon: '💼',
    feeds: [
      {
        url: 'https://www.bloomberg.com/feed/podcast/bloomberg-surveillance.xml',
        title: 'Bloomberg',
        description: 'Business and financial news'
      },
      {
        url: 'https://fortune.com/feed',
        title: 'Fortune',
        description: 'Business news and analysis'
      },
      {
        url: 'https://www.economist.com/rss',
        title: 'The Economist',
        description: 'International business and politics'
      },
      {
        url: 'https://www.wsj.com/xml/rss/3_7085.xml',
        title: 'Wall Street Journal - Business',
        description: 'Business and financial news'
      },
      {
        url: 'https://hbr.org/feed',
        title: 'Harvard Business Review',
        description: 'Management and business strategy'
      }
    ]
  },
  {
    id: 'programming',
    name: 'Programming',
    description: 'Coding tutorials, best practices, and developer news',
    icon: '👨‍💻',
    feeds: [
      {
        url: 'https://blog.golang.org/feed.atom',
        title: 'The Go Blog',
        description: 'Official Go programming language blog'
      },
      {
        url: 'https://css-tricks.com/feed/',
        title: 'CSS-Tricks',
        description: 'Web development tips and tutorials'
      },
      {
        url: 'https://martinfowler.com/feed.atom',
        title: 'Martin Fowler',
        description: 'Software development and design patterns'
      },
      {
        url: 'https://stackoverflow.blog/feed/',
        title: 'Stack Overflow Blog',
        description: 'Programming and developer community news'
      },
      {
        url: 'https://dev.to/feed',
        title: 'DEV Community',
        description: 'Developer articles and discussions'
      }
    ]
  }
];
