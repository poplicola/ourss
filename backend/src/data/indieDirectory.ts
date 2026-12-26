import { starterPacks } from './starterPacks';

export interface IndieDirectoryEntry {
  title: string;
  url: string;
  siteUrl: string;
  description: string;
  topics: string[];
  cadenceLabel: string;
}

/**
 * Curated offline directory of ~90 authentic, high-craft indie, editorial,
 * technical, design, localism, making, science, and culture RSS/Atom feeds.
 * Works out of the box on standalone SQLite with zero external dependencies.
 */
const curated: IndieDirectoryEntry[] = [
  // Design, Typography & Editorial Web
  {
    title: 'Dense Discovery',
    url: 'https://www.densediscovery.com/feed/',
    siteUrl: 'https://www.densediscovery.com/',
    description: 'Weekly curation of design, indie web, sustainable tech, and thoughtful digital culture by Kai Brach.',
    topics: ['design', 'web', 'indieweb', 'culture', 'technology'],
    cadenceLabel: '~1 / week',
  },
  {
    title: 'kottke.org',
    url: 'https://feeds.kottke.org/main',
    siteUrl: 'https://kottke.org/',
    description: 'Jason Kottke’s home of fine hypertext products — culture, science, design, and curious links since 1998.',
    topics: ['culture', 'design', 'web', 'essays', 'science'],
    cadenceLabel: '~3 / day',
  },
  {
    title: 'Craig Mod',
    url: 'https://craigmod.com/index.xml',
    siteUrl: 'https://craigmod.com/',
    description: 'Essays on walking Japan, books, publishing, photography, and small durable creative tools.',
    topics: ['books', 'essays', 'print', 'craft', 'localism', 'design'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Robin Rendle',
    url: 'https://robinrendle.com/feed.xml',
    siteUrl: 'https://robinrendle.com/',
    description: 'Notes on typography, CSS, personal websites, and the quiet craft of web design.',
    topics: ['typography', 'design', 'web', 'indieweb', 'essays'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'Frank Chimero',
    url: 'https://frankchimero.com/feed.xml',
    siteUrl: 'https://frankchimero.com/',
    description: 'Essays and studio notes on graphic design, technology, taste, and making things for the web.',
    topics: ['design', 'essays', 'web', 'craft', 'typography'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Maggie Appleton',
    url: 'https://maggieappleton.com/rss.xml',
    siteUrl: 'https://maggieappleton.com/',
    description: 'Illustrated essays and digital garden notes on visual thinking, design, anthropology, and software.',
    topics: ['design', 'essays', 'web', 'software', 'culture'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Austin Kleon',
    url: 'https://austinkleon.com/feed/',
    siteUrl: 'https://austinkleon.com/',
    description: 'Notebooks, collage, reading lists, and practical notes on keeping a daily creative practice.',
    topics: ['craft', 'books', 'art', 'culture', 'print'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Fonts In Use',
    url: 'https://fontsinuse.com/feed/',
    siteUrl: 'https://fontsinuse.com/',
    description: 'Independent archive of real-world typography across books, posters, packaging, and editorial design.',
    topics: ['typography', 'design', 'print', 'history'],
    cadenceLabel: '~1 / day',
  },
  {
    title: 'A Working Library',
    url: 'https://aworkinglibrary.com/feed/index.xml',
    siteUrl: 'https://aworkinglibrary.com/',
    description: 'Mandy Brown’s essays and book notes on leadership, technology, reading, and humane work.',
    topics: ['books', 'essays', 'culture', 'design'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'Adactio (Jeremy Keith)',
    url: 'https://adactio.com/journal/rss',
    siteUrl: 'https://adactio.com/',
    description: 'Web standards, progressive enhancement, indie web publishing, and music from Brighton.',
    topics: ['web', 'indieweb', 'design', 'software'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Ethan Marcotte',
    url: 'https://ethanmarcotte.com/wrote/feed.xml',
    siteUrl: 'https://ethanmarcotte.com/',
    description: 'Writing on responsive design, digital labor, and building a resilient open web.',
    topics: ['design', 'web', 'essays', 'technology'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Jim Nielsen’s Blog',
    url: 'https://blog.jim-nielsen.com/feed.xml',
    siteUrl: 'https://blog.jim-nielsen.com/',
    description: 'Thoughtful notes on web browsers, HTML craft, small tools, and UI design details.',
    topics: ['web', 'design', 'indieweb', 'software'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Manuel Moreale',
    url: 'https://manuelmoreale.com/feed/rss',
    siteUrl: 'https://manuelmoreale.com/',
    description: 'Minimalist web writing and the People and Blogs interview series celebrating personal sites.',
    topics: ['indieweb', 'web', 'essays', 'design'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'Steph Ango',
    url: 'https://stephango.com/feed.xml',
    siteUrl: 'https://stephango.com/',
    description: 'Essays on file-over-app durability, plain text tools, note-taking, and thoughtful design.',
    topics: ['software', 'design', 'essays', 'craft'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Ahmad Shadeed',
    url: 'https://ishadeed.com/feed.xml',
    siteUrl: 'https://ishadeed.com/',
    description: 'Deep visual guides to modern CSS layout, typography, and front-end architecture.',
    topics: ['web', 'design', 'software'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Josh W. Comeau',
    url: 'https://www.joshwcomeau.com/rss.xml',
    siteUrl: 'https://www.joshwcomeau.com/',
    description: 'Interactive tutorials on CSS, animation, React, and playful web craftsmanship.',
    topics: ['web', 'design', 'software'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Brad Frost',
    url: 'https://bradfrost.com/feed/',
    siteUrl: 'https://bradfrost.com/',
    description: 'Design systems, web craft, and creative collaboration.',
    topics: ['design', 'web', 'software'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'It’s Nice That',
    url: 'https://www.itsnicethat.com/rss',
    siteUrl: 'https://www.itsnicethat.com/',
    description: 'Illustration, graphic design, photography, and contemporary visual culture.',
    topics: ['design', 'art', 'print', 'culture'],
    cadenceLabel: '~5 / day',
  },
  {
    title: 'Colossal',
    url: 'https://www.thisiscolossal.com/feed/',
    siteUrl: 'https://www.thisiscolossal.com/',
    description: 'Art, design, ceramics, book arts, and contemporary craft from around the world.',
    topics: ['art', 'craft', 'design', 'culture'],
    cadenceLabel: '~3 / day',
  },
  {
    title: 'The Pudding',
    url: 'https://pudding.cool/feed/index.xml',
    siteUrl: 'https://pudding.cool/',
    description: 'Visual essays explaining ideas debated in culture with data and interactive journalism.',
    topics: ['data', 'design', 'culture', 'journalism'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'FlowingData',
    url: 'https://flowingdata.com/feed',
    siteUrl: 'https://flowingdata.com/',
    description: 'Nathan Yau’s daily look at data visualization, statistics, and cartography.',
    topics: ['data', 'design', 'science'],
    cadenceLabel: '~2 / day',
  },
  {
    title: 'Chris Coyier',
    url: 'https://chriscoyier.net/feed/',
    siteUrl: 'https://chriscoyier.net/',
    description: 'Web development, CSS links, indie publishing, and everyday front-end tinkering.',
    topics: ['web', 'software', 'indieweb'],
    cadenceLabel: '~4 / week',
  },

  // Craft, Making, Localism, Urbanism & Ecology
  {
    title: 'Low-Tech Magazine',
    url: 'https://solar.lowtechmagazine.com/feeds/all-en.atom.xml',
    siteUrl: 'https://solar.lowtechmagazine.com/',
    description: 'Solar-powered magazine investigating past and forgotten technologies, resilience, and practical energy craft.',
    topics: ['craft', 'localism', 'hardware', 'ecology', 'history', 'making'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Scope of Work',
    url: 'https://www.scopeofwork.net/rss/',
    siteUrl: 'https://www.scopeofwork.net/',
    description: 'Dispatch about manufacturing, industrial infrastructure, materials, and how physical things are actually made.',
    topics: ['craft', 'making', 'hardware', 'technology'],
    cadenceLabel: '~1 / week',
  },
  {
    title: 'Works in Progress',
    url: 'https://worksinprogress.co/feed/',
    siteUrl: 'https://worksinprogress.co/',
    description: 'Illustrated online magazine of new and underrated ideas to improve the world — cities, science, and engineering.',
    topics: ['essays', 'science', 'urbanism', 'history', 'technology'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Lost Art Press',
    url: 'https://blog.lostartpress.com/feed/',
    siteUrl: 'https://blog.lostartpress.com/',
    description: 'Hand-tool woodworking, chairmaking, small-batch bookbinding, and independent print publishing.',
    topics: ['craft', 'making', 'print', 'books'],
    cadenceLabel: '~4 / week',
  },
  {
    title: 'Strong Towns',
    url: 'https://www.strongtowns.org/journal?format=rss',
    siteUrl: 'https://www.strongtowns.org/',
    description: 'Bottom-up urbanism, municipal finance, walkable neighborhoods, and local civic resilience.',
    topics: ['localism', 'urbanism', 'architecture', 'essays'],
    cadenceLabel: '~2 / day',
  },
  {
    title: 'Places Journal',
    url: 'https://placesjournal.org/feed/',
    siteUrl: 'https://placesjournal.org/',
    description: 'Public scholarship on architecture, landscape, civic space, and urbanism.',
    topics: ['urbanism', 'architecture', 'essays', 'localism'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'City Observatory',
    url: 'https://cityobservatory.org/feed/',
    siteUrl: 'https://cityobservatory.org/',
    description: 'Data-driven research and commentary on cities, transit, housing, and neighborhood economies.',
    topics: ['urbanism', 'localism', 'data'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Orion Magazine',
    url: 'https://orionmagazine.org/feed/',
    siteUrl: 'https://orionmagazine.org/',
    description: 'Nature writing, ecology, place-based essays, and visual art.',
    topics: ['ecology', 'essays', 'localism', 'culture'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'Emergence Magazine',
    url: 'https://emergencemagazine.org/feed/',
    siteUrl: 'https://emergencemagazine.org/',
    description: 'Longform essays, photography, and audio exploring the threads connecting ecology, culture, and place.',
    topics: ['ecology', 'essays', 'culture', 'art'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Craftsmanship Magazine',
    url: 'https://craftsmanship.net/feed/',
    siteUrl: 'https://craftsmanship.net/',
    description: 'In-depth journalism profiling master makers, repairers, farmers, and artisans.',
    topics: ['craft', 'making', 'localism', 'journalism'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Core77',
    url: 'https://feeds.feedburner.com/core77/blog',
    siteUrl: 'https://www.core77.com/',
    description: 'Industrial design, fabrication techniques, tools, and product craft.',
    topics: ['design', 'making', 'craft', 'hardware'],
    cadenceLabel: '~3 / day',
  },
  {
    title: 'Branch Magazine',
    url: 'https://branch.climateaction.tech/feed/',
    siteUrl: 'https://branch.climateaction.tech/',
    description: 'Online magazine written by and for people who dream of a sustainable and just internet.',
    topics: ['ecology', 'web', 'technology', 'essays'],
    cadenceLabel: 'occasional',
  },

  // Software, Systems & Indie Engineering
  {
    title: 'Simon Willison’s Weblog',
    url: 'https://simonwillison.net/atom/everything/',
    siteUrl: 'https://simonwillison.net/',
    description: 'Daily engineering notes, SQLite tools, LLMs, Python, and sharp linkblogging from the creator of Datasette.',
    topics: ['software', 'technology', 'web', 'data'],
    cadenceLabel: '~3 / day',
  },
  {
    title: 'Julia Evans',
    url: 'https://jvns.ca/atom.xml',
    siteUrl: 'https://jvns.ca/',
    description: 'Accessible systems programming notes, networking, git, Linux tools, and handmade technical zines.',
    topics: ['software', 'technology', 'print', 'craft'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Overreacted',
    url: 'https://overreacted.io/rss.xml',
    siteUrl: 'https://overreacted.io/',
    description: 'Dan Abramov’s personal blog diving deep into React, UI mental models, and JavaScript.',
    topics: ['software', 'web', 'technology'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Dan Luu',
    url: 'https://danluu.com/atom.xml',
    siteUrl: 'https://danluu.com/',
    description: 'Empirical essays on hardware latency, software reliability, engineering organizations, and systems performance.',
    topics: ['software', 'hardware', 'essays', 'technology'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Hillel Wayne',
    url: 'https://buttondown.com/hillelwayne/rss',
    siteUrl: 'https://www.hillelwayne.com/',
    description: 'Formal methods, software history, empirical engineering, and how programming actually works.',
    topics: ['software', 'essays', 'history', 'technology'],
    cadenceLabel: '~3 / month',
  },
  {
    title: 'Interconnected',
    url: 'https://interconnected.org/home/feed',
    siteUrl: 'https://interconnected.org/home/',
    description: 'Matt Webb’s long-running blog on inventing hardware, AI interfaces, cities, and human-scale technology.',
    topics: ['technology', 'design', 'hardware', 'essays', 'indieweb'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'Rachel by the Bay',
    url: 'https://rachelbythebay.com/w/atom.xml',
    siteUrl: 'https://rachelbythebay.com/w/',
    description: 'War stories from operating large Unix systems, networking quirks, and pragmatic engineering.',
    topics: ['software', 'technology'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Bartosz Ciechanowski',
    url: 'https://ciechanow.ski/atom.xml',
    siteUrl: 'https://ciechanow.ski/',
    description: 'Extraordinary interactive 3D explainers on mechanical watches, bicycles, airfoils, lenses, and physics.',
    topics: ['science', 'craft', 'hardware', 'design', 'making'],
    cadenceLabel: 'occasional',
  },
  {
    title: 'Eli Bendersky’s website',
    url: 'https://eli.thegreenplace.net/feeds/all.atom.xml',
    siteUrl: 'https://eli.thegreenplace.net/',
    description: 'Clear technical articles on compilers, Go, Python, and systems programming.',
    topics: ['software', 'technology'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Fabien Sanglard',
    url: 'https://fabiensanglard.net/rss.xml',
    siteUrl: 'https://fabiensanglard.net/',
    description: 'Game engine archaeology, retro computer hardware, and graphics programming deep dives.',
    topics: ['software', 'hardware', 'history'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'fasterthanli.me',
    url: 'https://fasterthanli.me/index.xml',
    siteUrl: 'https://fasterthanli.me/',
    description: 'Deep, playful technical explorations of Rust, Linux internals, networking, and binaries.',
    topics: ['software', 'technology'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'matklad',
    url: 'https://matklad.github.io/feed.xml',
    siteUrl: 'https://matklad.github.io/',
    description: 'Systems architecture, Rust, language servers, and software craft by Alex Kladov.',
    topics: ['software', 'technology'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Xe Iaso',
    url: 'https://xeiaso.net/blog.rss',
    siteUrl: 'https://xeiaso.net/',
    description: 'Infrastructure, NixOS, self-hosting, Go, and candid writing on building independent tools.',
    topics: ['software', 'indieweb', 'technology'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'Drew DeVault’s blog',
    url: 'https://drewdevault.com/blog/index.xml',
    siteUrl: 'https://drewdevault.com/',
    description: 'Free software, minimalist systems, Wayland, Hare, and building small independent infrastructure.',
    topics: ['software', 'indieweb', 'technology'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Antirez',
    url: 'http://antirez.com/rss',
    siteUrl: 'http://antirez.com/',
    description: 'Salvatore Sanfilippo on C programming, small systems, electronics, and writing.',
    topics: ['software', 'hardware', 'essays'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Martin Fowler',
    url: 'https://martinfowler.com/feed.atom',
    siteUrl: 'https://martinfowler.com/',
    description: 'Software architecture, refactoring, and engineering practices.',
    topics: ['software', 'technology'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Lobsters',
    url: 'https://lobste.rs/rss',
    siteUrl: 'https://lobste.rs/',
    description: 'Computing-focused link aggregator with thoughtful technical commentary.',
    topics: ['software', 'technology', 'web'],
    cadenceLabel: '~15 / day',
  },
  {
    title: 'Hacker News Frontpage',
    url: 'https://hnrss.org/frontpage',
    siteUrl: 'https://news.ycombinator.com/',
    description: 'Front-page stories from Hacker News via hnrss.',
    topics: ['technology', 'software'],
    cadenceLabel: '~20 / day',
  },

  // Hardware, Electronics & Making
  {
    title: 'Ken Shirriff’s Blog',
    url: 'https://www.righto.com/feeds/posts/default',
    siteUrl: 'https://www.righto.com/',
    description: 'Reverse-engineering vintage silicon chips under a microscope — 8086, Apollo Guidance Computer, and more.',
    topics: ['hardware', 'history', 'science', 'making'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'bunnie’s blog',
    url: 'https://www.bunniestudios.com/blog/feed/',
    siteUrl: 'https://www.bunniestudios.com/blog/',
    description: 'Open-source hardware, Shenzhen supply chains, FPGA design, and hardware security by Andrew “bunnie” Huang.',
    topics: ['hardware', 'making', 'technology'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Hackaday',
    url: 'https://hackaday.com/blog/feed/',
    siteUrl: 'https://hackaday.com/',
    description: 'Daily hardware hacks, microcontrollers, retro repairs, machining, and indie electronics builds.',
    topics: ['hardware', 'making', 'craft', 'technology'],
    cadenceLabel: '~10 / day',
  },
  {
    title: 'Adafruit Blog',
    url: 'https://blog.adafruit.com/feed/',
    siteUrl: 'https://blog.adafruit.com/',
    description: 'Open-source electronics, CircuitPython, wearable craft, and maker projects.',
    topics: ['hardware', 'making', 'craft'],
    cadenceLabel: '~10 / day',
  },

  // Tech Commentary, Apple, Media & Indie Journalism
  {
    title: 'Daring Fireball',
    url: 'https://daringfireball.net/feeds/main',
    siteUrl: 'https://daringfireball.net/',
    description: 'John Gruber’s linked list and commentary on Apple, software design, and media.',
    topics: ['technology', 'design', 'web'],
    cadenceLabel: '~3 / day',
  },
  {
    title: 'MacStories',
    url: 'https://www.macstories.net/feed/',
    siteUrl: 'https://www.macstories.net/',
    description: 'Deep reviews of Apple platforms, indie apps, automation, and digital workflows.',
    topics: ['technology', 'software', 'design'],
    cadenceLabel: '~2 / day',
  },
  {
    title: 'Six Colors',
    url: 'https://feedpress.me/sixcolors',
    siteUrl: 'https://sixcolors.com/',
    description: 'Jason Snell and Dan Moren covering Apple, tech culture, and creative tools.',
    topics: ['technology', 'culture'],
    cadenceLabel: '~2 / day',
  },
  {
    title: 'Rest of World',
    url: 'https://restofworld.org/feed/latest',
    siteUrl: 'https://restofworld.org/',
    description: 'Independent global journalism reporting on technology’s impact outside the Western bubble.',
    topics: ['journalism', 'technology', 'culture'],
    cadenceLabel: '~2 / day',
  },
  {
    title: '404 Media',
    url: 'https://www.404media.co/rss/',
    siteUrl: 'https://www.404media.co/',
    description: 'Journalist-owned investigative reporting on technology, privacy, hacking, and internet culture.',
    topics: ['journalism', 'technology', 'culture'],
    cadenceLabel: '~4 / day',
  },
  {
    title: 'Defector',
    url: 'https://defector.com/feed',
    siteUrl: 'https://defector.com/',
    description: 'Employee-owned publication covering sports, culture, media, and internet ephemera.',
    topics: ['culture', 'journalism', 'essays'],
    cadenceLabel: '~6 / day',
  },
  {
    title: 'Ars Technica',
    url: 'https://feeds.arstechnica.com/arstechnica/index',
    siteUrl: 'https://arstechnica.com/',
    description: 'In-depth technology, space, science, and policy reporting.',
    topics: ['technology', 'science', 'journalism'],
    cadenceLabel: '~10 / day',
  },
  {
    title: 'Waxy.org',
    url: 'https://waxy.org/feed/',
    siteUrl: 'https://waxy.org/',
    description: 'Andy Baio’s links and investigations into independent internet culture, art, and open web oddities.',
    topics: ['indieweb', 'culture', 'web', 'technology'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Pluralistic',
    url: 'https://pluralistic.net/feed/',
    siteUrl: 'https://pluralistic.net/',
    description: 'Cory Doctorow’s daily linkblog on digital rights, antitrust, interoperability, and books.',
    topics: ['technology', 'essays', 'books', 'indieweb'],
    cadenceLabel: '~1 / day',
  },
  {
    title: 'Citation Needed (Molly White)',
    url: 'https://www.citationneeded.news/rss/',
    siteUrl: 'https://www.citationneeded.news/',
    description: 'Critical reporting on tech power, crypto, Wikipedia, and the open web.',
    topics: ['journalism', 'technology', 'indieweb'],
    cadenceLabel: '~1 / week',
  },
  {
    title: 'Anil Dash',
    url: 'https://www.anildash.com/feed.xml',
    siteUrl: 'https://www.anildash.com/',
    description: 'Essays on ethical technology, humane web culture, music, and indie publishing.',
    topics: ['indieweb', 'culture', 'technology', 'essays'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Garbage Day',
    url: 'https://www.garbageday.email/feed',
    siteUrl: 'https://www.garbageday.email/',
    description: 'Ryan Broderick’s dispatches on internet culture and platforms.',
    topics: ['culture', 'web', 'journalism'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Aftermath',
    url: 'https://aftermath.site/feed',
    siteUrl: 'https://aftermath.site/',
    description: 'Worker-owned site about video games, labor, and digital culture.',
    topics: ['culture', 'journalism', 'technology'],
    cadenceLabel: '~4 / day',
  },
  {
    title: 'Hell Gate',
    url: 'https://hellgatenyc.com/rss/',
    siteUrl: 'https://hellgatenyc.com/',
    description: 'Worker-owned local journalism reporting on New York City politics, transit, and culture.',
    topics: ['localism', 'journalism', 'urbanism'],
    cadenceLabel: '~4 / day',
  },
  {
    title: 'Stratechery',
    url: 'https://stratechery.com/feed/',
    siteUrl: 'https://stratechery.com/',
    description: 'Ben Thompson’s analysis of the business and strategy of technology and media.',
    topics: ['technology', 'essays'],
    cadenceLabel: '~2 / week',
  },

  // Science, Philosophy, History & Ideas
  {
    title: 'Quanta Magazine',
    url: 'https://www.quantamagazine.org/feed/',
    siteUrl: 'https://www.quantamagazine.org/',
    description: 'Illuminating journalism on mathematics, physics, biology, and computer science.',
    topics: ['science', 'journalism', 'essays'],
    cadenceLabel: '~4 / week',
  },
  {
    title: 'Aeon',
    url: 'https://aeon.co/feed.rss',
    siteUrl: 'https://aeon.co/',
    description: 'Longform essays on philosophy, science, history, and the examined life.',
    topics: ['essays', 'science', 'culture', 'history'],
    cadenceLabel: '~1 / day',
  },
  {
    title: 'Psyche',
    url: 'https://psyche.co/feed',
    siteUrl: 'https://psyche.co/',
    description: 'Practical guides and essays on psychology, philosophy, and human craft.',
    topics: ['essays', 'culture', 'science'],
    cadenceLabel: '~4 / week',
  },
  {
    title: 'Asimov Press',
    url: 'https://press.asimov.com/feed',
    siteUrl: 'https://press.asimov.com/',
    description: 'Scientific essays, print books, and reporting on biology and biotech craft.',
    topics: ['science', 'essays', 'print'],
    cadenceLabel: '~2 / month',
  },
  {
    title: 'Nautilus',
    url: 'https://nautil.us/feed/',
    siteUrl: 'https://nautil.us/',
    description: 'Narrative science journalism connecting physics, biology, art, and philosophy.',
    topics: ['science', 'culture', 'essays'],
    cadenceLabel: '~4 / week',
  },
  {
    title: 'Undark Magazine',
    url: 'https://undark.org/feed/',
    siteUrl: 'https://undark.org/',
    description: 'Independent digital magazine exploring the intersection of science and society.',
    topics: ['science', 'journalism'],
    cadenceLabel: '~1 / day',
  },
  {
    title: 'Noema Magazine',
    url: 'https://www.noemamag.com/feed/',
    siteUrl: 'https://www.noemamag.com/',
    description: 'Essays and reporting on governance, philosophy, technology, and ecology.',
    topics: ['essays', 'culture', 'ecology', 'technology'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Asterisk Magazine',
    url: 'https://asteriskmag.com/feed',
    siteUrl: 'https://asteriskmag.com/',
    description: 'Quarterly journal of thoughtful essays on science, policy, and institutional design.',
    topics: ['essays', 'science', 'print'],
    cadenceLabel: '~1 / month',
  },

  // Books, Print, Art, Archives & Culture
  {
    title: 'The Marginalian',
    url: 'https://www.themarginalian.org/feed/',
    siteUrl: 'https://www.themarginalian.org/',
    description: 'Maria Popova’s meditations on literature, science, art, poetry, and philosophy.',
    topics: ['books', 'essays', 'art', 'culture', 'science'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'The Public Domain Review',
    url: 'https://publicdomainreview.org/rss.xml',
    siteUrl: 'https://publicdomainreview.org/',
    description: 'Essays and curated collections celebrating curious works from the history of art, literature, and print.',
    topics: ['history', 'art', 'books', 'print', 'culture'],
    cadenceLabel: '~2 / week',
  },
  {
    title: 'Literary Hub',
    url: 'https://lithub.com/feed/',
    siteUrl: 'https://lithub.com/',
    description: 'Daily literary essays, book excerpts, independent bookstore culture, and criticism.',
    topics: ['books', 'culture', 'essays'],
    cadenceLabel: '~8 / day',
  },
  {
    title: 'Longreads',
    url: 'https://longreads.com/feed/',
    siteUrl: 'https://longreads.com/',
    description: 'Curated reading lists and original essays celebrating in-depth nonfiction.',
    topics: ['essays', 'journalism', 'books', 'culture'],
    cadenceLabel: '~1 / day',
  },
  {
    title: 'Hyperallergic',
    url: 'https://hyperallergic.com/feed/',
    siteUrl: 'https://hyperallergic.com/',
    description: 'Independent art criticism, museum reporting, and visual culture.',
    topics: ['art', 'culture', 'journalism'],
    cadenceLabel: '~5 / day',
  },
  {
    title: 'Atlas Obscura',
    url: 'https://www.atlasobscura.com/feeds/latest',
    siteUrl: 'https://www.atlasobscura.com/',
    description: 'Wondrous places, local food traditions, curious archives, and hidden history.',
    topics: ['history', 'localism', 'culture'],
    cadenceLabel: '~3 / day',
  },
  {
    title: 'Open Culture',
    url: 'https://www.openculture.com/feed',
    siteUrl: 'https://www.openculture.com/',
    description: 'Free cultural archives, historical films, books, typography, and university lectures.',
    topics: ['culture', 'books', 'history', 'art'],
    cadenceLabel: '~4 / day',
  },
  {
    title: 'Spoon & Tamago',
    url: 'https://www.spoon-tamago.com/feed/',
    siteUrl: 'https://www.spoon-tamago.com/',
    description: 'Japanese art, architecture, craft, and contemporary design.',
    topics: ['design', 'craft', 'architecture', 'art'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Ribbonfarm',
    url: 'https://www.ribbonfarm.com/feed/',
    siteUrl: 'https://www.ribbonfarm.com/',
    description: 'Venkatesh Rao’s longform explorations of systems, institutions, and cultural weirdness.',
    topics: ['essays', 'culture', 'technology'],
    cadenceLabel: '~1 / month',
  },
  {
    title: 'Five Books',
    url: 'https://fivebooks.com/feed/',
    siteUrl: 'https://fivebooks.com/',
    description: 'Expert interviews recommending the five best books on every subject.',
    topics: ['books', 'culture', 'history'],
    cadenceLabel: '~3 / week',
  },
  {
    title: 'Dirt',
    url: 'https://dirt.fyi/rss/',
    siteUrl: 'https://dirt.fyi/',
    description: 'Independent newsletter on digital entertainment, taste, and contemporary media.',
    topics: ['culture', 'essays', 'web'],
    cadenceLabel: '~3 / week',
  },
];

function mergeDirectory(): IndieDirectoryEntry[] {
  const entries = new Map<string, IndieDirectoryEntry>();
  function add(entry: IndieDirectoryEntry) {
    const url = new URL(entry.url);
    url.searchParams.sort();
    const key = url.host.replace(/^www\./, '') + url.pathname.replace(/\/+$/, '') + url.search;
    const existing = entries.get(key);
    if (existing) existing.topics = [...new Set([...existing.topics, ...entry.topics])];
    else entries.set(key, { ...entry });
  }
  curated.forEach(add);
  for (const pack of starterPacks) {
    for (const feed of pack.feeds) {
      add({ ...feed, siteUrl: new URL(feed.url).origin, topics: [pack.id], cadenceLabel: 'Frequency unknown' });
    }
  }
  return [...entries.values()];
}

export const indieDirectory = mergeDirectory();

const MULTI_TENANT_ROOTS = new Set([
  'github.io',
  'substack.com',
  'buttondown.com',
  'buttondown.email',
  'feedpress.me',
  'feedburner.com',
  'wordpress.com',
  'blogspot.com',
  'medium.com',
  'tumblr.com',
  'neocities.org',
  'bearblog.dev',
  'bsky.app',
  'climateaction.tech',
  'ghost.io',
  'beehiiv.com',
  'netlify.app',
  'vercel.app',
  'pages.dev',
  'micro.blog',
  'pika.page',
  'leaflet.pub',
]);

const TWO_PART_TLDS = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'org.au',
  'net.au',
  'co.nz',
  'co.jp',
  'com.br',
  'co.in',
  'co.za',
]);

function normalizeHost(raw: string): string | null {
  try {
    const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    return new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

export function getRegistrableDomain(hostOrUrl: string): string | null {
  const host = hostOrUrl.includes('://') || hostOrUrl.includes('/')
    ? normalizeHost(hostOrUrl)
    : hostOrUrl.toLowerCase().replace(/^www\./, '');
  if (!host) return null;
  const parts = host.split('.').filter(Boolean);
  if (parts.length < 2) return null;
  const lastTwo = parts.slice(-2).join('.');
  if (TWO_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return lastTwo;
}

export function findDirectoryEntryByDomain(domainOrUrl: string): IndieDirectoryEntry | undefined {
  const targetHost = normalizeHost(domainOrUrl);
  if (!targetHost) return undefined;

  // Pass 1: exact normalized hostname match
  const exact = indieDirectory.find(entry => {
    const siteHost = normalizeHost(entry.siteUrl);
    const feedHost = normalizeHost(entry.url);
    return siteHost === targetHost || feedHost === targetHost;
  });
  if (exact) return exact;

  // Pass 2: subdomain / registrable-domain fallback (e.g. www.lowtechmagazine.com <-> solar.lowtechmagazine.com)
  const targetRoot = getRegistrableDomain(targetHost);
  if (!targetRoot || MULTI_TENANT_ROOTS.has(targetRoot)) return undefined;

  return indieDirectory.find(entry => {
    const siteHost = normalizeHost(entry.siteUrl);
    const siteRoot = siteHost ? getRegistrableDomain(siteHost) : null;
    if (siteRoot && !MULTI_TENANT_ROOTS.has(siteRoot) && siteRoot === targetRoot) {
      return true;
    }
    const feedHost = normalizeHost(entry.url);
    const feedRoot = feedHost ? getRegistrableDomain(feedHost) : null;
    if (feedRoot && !MULTI_TENANT_ROOTS.has(feedRoot) && feedRoot === targetRoot) {
      return true;
    }
    return false;
  });
}

export function getDirectoryTopics(): Array<{ topic: string; count: number }> {
  const counts = new Map<string, number>();
  for (const entry of indieDirectory) {
    for (const topic of entry.topics) {
      counts.set(topic, (counts.get(topic) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic));
}

export function searchIndieDirectory(
  query: string,
  topic?: string,
  limit = 20
): Array<IndieDirectoryEntry & { score: number }> {
  const cleanQuery = (query || '').trim().toLowerCase();
  const cleanTopic = (topic || '').trim().toLowerCase();
  const tokens = cleanQuery
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length > 0);

  const scored: Array<IndieDirectoryEntry & { score: number }> = [];

  for (const entry of indieDirectory) {
    if (cleanTopic) {
      const topicHit = entry.topics.some(t => t === cleanTopic);
      if (!topicHit) continue;
    }

    if (tokens.length === 0) {
      scored.push({ ...entry, score: cleanTopic ? 10 : 1 });
      continue;
    }

    const title = entry.title.toLowerCase();
    const desc = entry.description.toLowerCase();
    const site = entry.siteUrl.toLowerCase();
    const topicsJoined = entry.topics.join(' ');

    let score = 0;

    if (title === cleanQuery) score += 100;
    else if (title.startsWith(cleanQuery)) score += 60;
    else if (title.includes(cleanQuery)) score += 40;

    if (entry.topics.includes(cleanQuery)) score += 50;
    if (site.includes(cleanQuery)) score += 30;
    if (desc.includes(cleanQuery)) score += 20;

    let matchedTokens = 0;
    for (const token of tokens) {
      let tokenHit = false;
      if (title.includes(token)) {
        score += 18;
        tokenHit = true;
      }
      if (entry.topics.some(t => t === token)) {
        score += 22;
        tokenHit = true;
      } else if (topicsJoined.includes(token)) {
        score += 12;
        tokenHit = true;
      }
      if (site.includes(token)) {
        score += 10;
        tokenHit = true;
      }
      if (desc.includes(token)) {
        score += 8;
        tokenHit = true;
      }
      if (tokenHit) matchedTokens++;
    }

    if (tokens.length > 1 && matchedTokens === tokens.length) {
      score += 15;
    }

    if (score > 0) {
      scored.push({ ...entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  return scored.slice(0, Math.max(1, limit));
}
