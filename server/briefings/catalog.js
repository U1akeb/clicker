// Ready-made sources people can pick from, grouped by interest.
// Every URL here is an RSS/Atom feed (or a page with one) that the collector can read without a login.
export const CATALOG = [
  {
    id: 'ai',
    label: 'AI',
    emoji: '🤖',
    description: 'New models, AI tools, research and companies',
    sources: [
      { name: 'OpenAI News', url: 'https://openai.com/news/rss.xml' },
      { name: 'Anthropic News', url: 'https://www.anthropic.com/news' },
      { name: 'Google DeepMind', url: 'https://deepmind.google/blog/rss.xml' },
      { name: 'Google AI', url: 'https://blog.google/technology/ai/rss/' },
      { name: 'Hugging Face', url: 'https://huggingface.co/blog/feed.xml' },
      { name: 'The Verge – AI', url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml' },
      { name: 'MIT Tech Review – AI', url: 'https://www.technologyreview.com/topic/artificial-intelligence/feed' },
      { name: "Simon Willison's blog", url: 'https://simonwillison.net/atom/everything/' }
    ]
  },
  {
    id: 'tech',
    label: 'Tech',
    emoji: '💻',
    description: 'Gadgets, apps, big tech and the internet',
    sources: [
      { name: 'TechCrunch', url: 'https://techcrunch.com/feed/' },
      { name: 'The Verge', url: 'https://www.theverge.com/rss/index.xml' },
      { name: 'Ars Technica', url: 'https://feeds.arstechnica.com/arstechnica/index' },
      { name: 'Wired', url: 'https://www.wired.com/feed/rss' },
      { name: 'Engadget', url: 'https://www.engadget.com/rss.xml' },
      { name: 'Hacker News', url: 'https://news.ycombinator.com/rss' }
    ]
  },
  {
    id: 'dev',
    label: 'Programming',
    emoji: '🧑‍💻',
    description: 'Developer tools, open source and coding',
    sources: [
      { name: 'GitHub Blog', url: 'https://github.blog/feed/' },
      { name: 'DEV Community', url: 'https://dev.to/feed' },
      { name: 'Hacker News', url: 'https://news.ycombinator.com/rss' }
    ]
  },
  {
    id: 'movies',
    label: 'Movies & TV',
    emoji: '🎬',
    description: 'New releases, trailers, shows and Hollywood news',
    sources: [
      { name: 'Variety', url: 'https://variety.com/feed/' },
      { name: 'Deadline', url: 'https://deadline.com/feed/' },
      { name: 'The Hollywood Reporter', url: 'https://www.hollywoodreporter.com/feed/' },
      { name: 'Collider', url: 'https://collider.com/feed/' },
      { name: 'Screen Rant', url: 'https://screenrant.com/feed/' }
    ]
  },
  {
    id: 'sports',
    label: 'Sports',
    emoji: '⚽',
    description: 'Football, results, transfers and big games',
    sources: [
      { name: 'BBC Sport', url: 'https://feeds.bbci.co.uk/sport/rss.xml' },
      { name: 'BBC Football', url: 'https://feeds.bbci.co.uk/sport/football/rss.xml' },
      { name: 'Sky Sports Football', url: 'https://www.skysports.com/rss/12040' }
    ]
  },
  {
    id: 'music',
    label: 'Music',
    emoji: '🎵',
    description: 'New albums, artists and music news',
    sources: [
      { name: 'Billboard', url: 'https://www.billboard.com/feed/' },
      { name: 'Pitchfork', url: 'https://pitchfork.com/feed/feed-news/rss' },
      { name: 'Rolling Stone – Music', url: 'https://www.rollingstone.com/music/feed/' }
    ]
  },
  {
    id: 'gaming',
    label: 'Gaming',
    emoji: '🎮',
    description: 'Game releases, reviews and industry news',
    sources: [
      { name: 'IGN', url: 'https://feeds.feedburner.com/ign/all' },
      { name: 'Polygon', url: 'https://www.polygon.com/rss/index.xml' },
      { name: 'PC Gamer', url: 'https://www.pcgamer.com/rss/' },
      { name: 'Kotaku', url: 'https://kotaku.com/rss' }
    ]
  },
  {
    id: 'science',
    label: 'Science & Space',
    emoji: '🔭',
    description: 'Discoveries, space missions and research',
    sources: [
      { name: 'NASA', url: 'https://www.nasa.gov/news-release/feed/' },
      { name: 'Space.com', url: 'https://www.space.com/feeds/all' },
      { name: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/all.xml' },
      { name: 'Quanta Magazine', url: 'https://www.quantamagazine.org/feed/' }
    ]
  },
  {
    id: 'health',
    label: 'Health & Medicine',
    emoji: '🩺',
    description: 'Medical research, biotech and health tech',
    sources: [
      { name: 'STAT News', url: 'https://www.statnews.com/feed/' },
      { name: 'Medical Xpress', url: 'https://medicalxpress.com/rss-feed/' },
      { name: 'ScienceDaily – Health', url: 'https://www.sciencedaily.com/rss/health_medicine.xml' }
    ]
  },
  {
    id: 'business',
    label: 'Business & Startups',
    emoji: '📈',
    description: 'Markets, startups and funding',
    sources: [
      { name: 'CNBC', url: 'https://www.cnbc.com/id/10001147/device/rss/rss.html' },
      { name: 'TechCrunch', url: 'https://techcrunch.com/feed/' }
    ]
  },
  {
    id: 'crypto',
    label: 'Crypto',
    emoji: '🪙',
    description: 'Bitcoin, Ethereum and Web3 news',
    sources: [
      { name: 'Decrypt', url: 'https://decrypt.co/feed' },
      { name: 'Cointelegraph', url: 'https://cointelegraph.com/rss' }
    ]
  },
  {
    id: 'world',
    label: 'World News',
    emoji: '🌍',
    description: 'What is happening around the world',
    sources: [
      { name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
      { name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
      { name: 'NPR News', url: 'https://feeds.npr.org/1001/rss.xml' }
    ]
  },
  {
    id: 'africa',
    label: 'Africa & Ethiopia',
    emoji: '🌍',
    description: 'News from Ethiopia and across Africa',
    sources: [
      { name: 'BBC Africa', url: 'https://feeds.bbci.co.uk/news/world/africa/rss.xml' },
      { name: 'The Reporter Ethiopia', url: 'https://www.thereporterethiopia.com/feed/' }
    ]
  }
];
