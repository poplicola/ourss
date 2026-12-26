import { prisma } from '../config/database';
import { env } from '../config/env';
import { safeFetch } from '../utils/safeFetch';
import {
  indieDirectory,
  IndieDirectoryEntry,
} from '../data/indieDirectory';

const KAGI_SMALLWEB_FEED_LIST_URL =
  'https://raw.githubusercontent.com/kagisearch/smallweb/main/smallweb.txt';
const USER_AGENT = 'ourss Small Web Index/1.0';
const SYNC_FETCH_TIMEOUT_MS = 8_000;
const SYNC_MAX_BYTES = 4 * 1024 * 1024;
const UPSERT_CHUNK_SIZE = 500;
const SQLITE_SUB_BATCH_SIZE = 100; // 100 * 5 params = 500 (safe under SQLite's 999 param cap)
const SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_INITIAL_DELAY_MS = 15_000;

export interface SmallWebEntry {
  domain: string;
  feedUrl: string;
  title: string | null;
  source: string;
  syncedAt?: string | null;
  description?: string | null;
  topics?: string[];
}

interface CuratedSmallWebSeed {
  domain: string;
  feedUrl: string;
  title: string;
  description?: string;
  topics?: string[];
}

/**
 * Curated offline seed of ~120 genuine Kagi Small Web & indie personal blog domains.
 * Combined with indieDirectory.ts so provenance lookups and smallweb: search work
 * immediately offline, in air-gapped boots, and in automated tests without network access.
 */
const CURATED_SMALLWEB_SEEDS: CuratedSmallWebSeed[] = [
  // Personal engineering, systems & indie computing blogs
  { domain: 'jvns.ca', feedUrl: 'https://jvns.ca/atom.xml', title: 'Julia Evans', topics: ['software', 'linux', 'zines'] },
  { domain: 'danluu.com', feedUrl: 'https://danluu.com/atom.xml', title: 'Dan Luu', topics: ['software', 'hardware', 'systems'] },
  { domain: 'rachelbythebay.com', feedUrl: 'https://rachelbythebay.com/w/atom.xml', title: 'Rachel by the Bay', topics: ['unix', 'systems', 'software'] },
  { domain: 'ciechanow.ski', feedUrl: 'https://ciechanow.ski/atom.xml', title: 'Bartosz Ciechanowski', topics: ['science', 'physics', 'explainers'] },
  { domain: 'simonwillison.net', feedUrl: 'https://simonwillison.net/atom/everything/', title: "Simon Willison's Weblog", topics: ['software', 'sqlite', 'python'] },
  { domain: 'fabiensanglard.net', feedUrl: 'https://fabiensanglard.net/rss.xml', title: 'Fabien Sanglard', topics: ['graphics', 'retro', 'hardware'] },
  { domain: 'fasterthanli.me', feedUrl: 'https://fasterthanli.me/index.xml', title: 'fasterthanli.me', topics: ['rust', 'linux', 'systems'] },
  { domain: 'matklad.github.io', feedUrl: 'https://matklad.github.io/feed.xml', title: 'matklad', topics: ['rust', 'compilers', 'software'] },
  { domain: 'eli.thegreenplace.net', feedUrl: 'https://eli.thegreenplace.net/feeds/all.atom.xml', title: "Eli Bendersky's website", topics: ['compilers', 'go', 'python'] },
  { domain: 'xeiaso.net', feedUrl: 'https://xeiaso.net/blog.rss', title: 'Xe Iaso', topics: ['nixos', 'self-hosting', 'software'] },
  { domain: 'drewdevault.com', feedUrl: 'https://drewdevault.com/blog/index.xml', title: "Drew DeVault's blog", topics: ['foss', 'systems', 'indieweb'] },
  { domain: 'antirez.com', feedUrl: 'http://antirez.com/rss', title: 'Antirez', topics: ['c', 'systems', 'hardware'] },
  { domain: 'righto.com', feedUrl: 'https://www.righto.com/feeds/posts/default', title: "Ken Shirriff's Blog", topics: ['hardware', 'silicon', 'history'] },
  { domain: 'bunniestudios.com', feedUrl: 'https://www.bunniestudios.com/blog/feed/', title: "bunnie's blog", topics: ['hardware', 'fpga', 'making'] },
  { domain: 'overreacted.io', feedUrl: 'https://overreacted.io/rss.xml', title: 'Overreacted', topics: ['javascript', 'web', 'software'] },
  { domain: 'nullprogram.com', feedUrl: 'https://nullprogram.com/feed/', title: 'null program (Chris Wellons)', topics: ['c', 'systems', 'software'] },
  { domain: 'research.swtch.com', feedUrl: 'https://research.swtch.com/feed.atom', title: 'research!rsc (Russ Cox)', topics: ['go', 'algorithms', 'systems'] },
  { domain: 'danwang.co', feedUrl: 'https://danwang.co/feed/', title: 'Dan Wang', topics: ['essays', 'technology', 'manufacturing'] },
  { domain: 'gwern.net', feedUrl: 'https://gwern.net/atom.xml', title: 'Gwern.net', topics: ['essays', 'statistics', 'research'] },
  { domain: 'maciejceglowski.com', feedUrl: 'https://blog.idlewords.com/index.xml', title: 'Idle Words (Maciej Ceglowski)', topics: ['essays', 'web', 'culture'] },
  { domain: 'idlewords.com', feedUrl: 'https://idlewords.com/index.xml', title: 'Idle Words', topics: ['essays', 'web', 'history'] },
  { domain: 'dancol.org', feedUrl: 'https://dancol.org/atom.xml', title: 'Daniel Colascione', topics: ['systems', 'linux'] },
  { domain: 'lcamtuf.substack.com', feedUrl: 'https://lcamtuf.substack.com/feed', title: 'lcamtuf’s thing', topics: ['security', 'electronics', 'hardware'] },
  { domain: 'mjg59.dreamwidth.org', feedUrl: 'https://mjg59.dreamwidth.org/data/rss', title: 'Matthew Garrett', topics: ['linux', 'hardware', 'security'] },
  { domain: 'jgc.org', feedUrl: 'https://blog.jgc.org/feeds/posts/default', title: 'John Graham-Cumming', topics: ['software', 'networking', 'history'] },
  { domain: 'utcc.utoronto.ca', feedUrl: 'https://utcc.utoronto.ca/~cks/space/blog/?atom', title: "Chris's Wiki", topics: ['unix', 'sysadmin', 'networking'] },
  { domain: 'without.boats', feedUrl: 'https://without.boats/index.xml', title: 'withoutboats', topics: ['rust', 'programming-languages'] },
  { domain: 'smallcultfollowing.com', feedUrl: 'https://smallcultfollowing.com/babysteps/atom.xml', title: 'baby steps (Niko Matsakis)', topics: ['rust', 'compilers'] },
  { domain: 'smallstep.com', feedUrl: 'https://smallstep.com/blog/rss.xml', title: 'Smallstep', topics: ['security', 'cryptography', 'infrastructure'] },
  { domain: 'tonsky.me', feedUrl: 'https://tonsky.me/blog/atom.xml', title: 'Tonsky (Nikita Prokopov)', topics: ['design', 'software', 'typography'] },
  { domain: 'raphlinus.github.io', feedUrl: 'https://raphlinus.github.io/feed.xml', title: 'Raph Levien’s blog', topics: ['typography', 'graphics', 'rust'] },
  { domain: 'journal.stuffwithstuff.com', feedUrl: 'https://journal.stuffwithstuff.com/rss.xml', title: 'journal.stuffwithstuff.com (Bob Nystrom)', topics: ['compilers', 'games', 'software'] },
  { domain: 'bernsteinbear.com', feedUrl: 'https://bernsteinbear.com/feed.xml', title: 'Max Bernstein', topics: ['compilers', 'virtual-machines', 'software'] },
  { domain: 'wingolog.org', feedUrl: 'https://wingolog.org/feed/atom', title: 'wingolog (Andy Wingo)', topics: ['compilers', 'scheme', 'web'] },
  { domain: 'eev.ee', feedUrl: 'https://eev.ee/feeds/blog.atom.xml', title: 'fuzzy notepad (eevee)', topics: ['software', 'games', 'web'] },
  { domain: 'aphyr.com', feedUrl: 'https://aphyr.com/posts.atom', title: 'Kyle Kingsbury (Aphyr)', topics: ['distributed-systems', 'databases'] },
  { domain: 'notes.eatonphil.com', feedUrl: 'https://notes.eatonphil.com/rss.xml', title: 'Phil Eaton', topics: ['databases', 'compilers', 'systems'] },
  { domain: 'catern.com', feedUrl: 'https://catern.com/atom.xml', title: 'catern', topics: ['linux', 'systems', 'networking'] },
  { domain: 'jvns.github.io', feedUrl: 'https://jvns.ca/atom.xml', title: 'Julia Evans Notes', topics: ['software', 'systems'] },
  { domain: 'mitchellh.com', feedUrl: 'https://mitchellh.com/feed.xml', title: 'Mitchell Hashimoto', topics: ['systems', 'terminals', 'zig'] },
  { domain: 'ziglang.org', feedUrl: 'https://ziglang.org/news/index.xml', title: 'Zig News', topics: ['zig', 'compilers', 'systems'] },
  { domain: 'andrewkelley.me', feedUrl: 'https://andrewkelley.me/rss.xml', title: 'Andrew Kelley', topics: ['zig', 'systems', 'audio'] },
  { domain: 'scattered-thoughts.net', feedUrl: 'https://www.scattered-thoughts.net/atom.xml', title: 'Scattered Thoughts (Jamie Brandon)', topics: ['databases', 'programming-languages'] },
  { domain: 'use-the-index-luke.com', feedUrl: 'https://use-the-index-luke.com/blog/feed', title: 'Use The Index, Luke', topics: ['databases', 'sql', 'performance'] },
  { domain: 'sqlite.org', feedUrl: 'https://www.sqlite.org/changes.html', title: 'SQLite Release Notes', topics: ['sqlite', 'databases'] },
  { domain: 'fly.io', feedUrl: 'https://fly.io/blog/feed.xml', title: 'Fly.io Engineering', topics: ['infrastructure', 'distributed-systems'] },
  { domain: 'tailscale.com', feedUrl: 'https://tailscale.com/blog/index.xml', title: 'Tailscale Blog', topics: ['networking', 'security', 'infrastructure'] },
  { domain: 'oxide.computer', feedUrl: 'https://oxide.computer/rss.xml', title: 'Oxide Computer Company', topics: ['hardware', 'rust', 'systems'] },
  { domain: 'm-cacm.acm.org', feedUrl: 'https://cacm.acm.org/feed/', title: 'Communications of the ACM', topics: ['research', 'computing'] },
  { domain: 'bjango.com', feedUrl: 'https://bjango.com/articles/index.xml', title: 'Bjango Articles', topics: ['design', 'icons', 'typography'] },

  // Indie Web, Personal Sites, Blogging, Design & Typography
  { domain: 'craigmod.com', feedUrl: 'https://craigmod.com/index.xml', title: 'Craig Mod', topics: ['books', 'walking', 'print', 'craft'] },
  { domain: 'robinrendle.com', feedUrl: 'https://robinrendle.com/feed.xml', title: 'Robin Rendle', topics: ['typography', 'design', 'indieweb'] },
  { domain: 'frankchimero.com', feedUrl: 'https://frankchimero.com/feed.xml', title: 'Frank Chimero', topics: ['design', 'essays', 'web'] },
  { domain: 'maggieappleton.com', feedUrl: 'https://maggieappleton.com/rss.xml', title: 'Maggie Appleton', topics: ['digital-gardens', 'design', 'essays'] },
  { domain: 'adactio.com', feedUrl: 'https://adactio.com/journal/rss', title: 'Adactio (Jeremy Keith)', topics: ['indieweb', 'web', 'standards'] },
  { domain: 'ethanmarcotte.com', feedUrl: 'https://ethanmarcotte.com/wrote/feed.xml', title: 'Ethan Marcotte', topics: ['design', 'web', 'essays'] },
  { domain: 'blog.jim-nielsen.com', feedUrl: 'https://blog.jim-nielsen.com/feed.xml', title: "Jim Nielsen's Blog", topics: ['web', 'design', 'indieweb'] },
  { domain: 'manuelmoreale.com', feedUrl: 'https://manuelmoreale.com/feed/rss', title: 'Manuel Moreale', topics: ['indieweb', 'blogs', 'design'] },
  { domain: 'stephango.com', feedUrl: 'https://stephango.com/feed.xml', title: 'Steph Ango', topics: ['tools', 'plain-text', 'design'] },
  { domain: 'aworkinglibrary.com', feedUrl: 'https://aworkinglibrary.com/feed/index.xml', title: 'A Working Library (Mandy Brown)', topics: ['books', 'essays', 'leadership'] },
  { domain: 'kottke.org', feedUrl: 'https://feeds.kottke.org/main', title: 'kottke.org', topics: ['culture', 'design', 'links'] },
  { domain: 'densediscovery.com', feedUrl: 'https://www.densediscovery.com/feed/', title: 'Dense Discovery', topics: ['design', 'indieweb', 'culture'] },
  { domain: 'interconnected.org', feedUrl: 'https://interconnected.org/home/feed', title: 'Interconnected (Matt Webb)', topics: ['hardware', 'design', 'indieweb'] },
  { domain: 'waxy.org', feedUrl: 'https://waxy.org/feed/', title: 'Waxy.org (Andy Baio)', topics: ['indieweb', 'culture', 'archives'] },
  { domain: 'pluralistic.net', feedUrl: 'https://pluralistic.net/feed/', title: 'Pluralistic (Cory Doctorow)', topics: ['technology', 'open-web', 'books'] },
  { domain: 'anildash.com', feedUrl: 'https://www.anildash.com/feed.xml', title: 'Anil Dash', topics: ['indieweb', 'culture', 'web'] },
  { domain: 'chriscoyier.net', feedUrl: 'https://chriscoyier.net/feed/', title: 'Chris Coyier', topics: ['web', 'css', 'indieweb'] },
  { domain: 'ishadeed.com', feedUrl: 'https://ishadeed.com/feed.xml', title: 'Ahmad Shadeed', topics: ['css', 'design', 'web'] },
  { domain: 'joshwcomeau.com', feedUrl: 'https://www.joshwcomeau.com/rss.xml', title: 'Josh W. Comeau', topics: ['css', 'web', 'craft'] },
  { domain: 'bradfrost.com', feedUrl: 'https://bradfrost.com/feed/', title: 'Brad Frost', topics: ['design-systems', 'web'] },
  { domain: 'daringfireball.net', feedUrl: 'https://daringfireball.net/feeds/main', title: 'Daring Fireball', topics: ['apple', 'design', 'technology'] },
  { domain: 'macwright.com', feedUrl: 'https://macwright.com/rss.xml', title: 'Tom MacWright', topics: ['maps', 'web', 'indieweb'] },
  { domain: 'benji.dog', feedUrl: 'https://www.benji.dog/all.xml', title: 'benji.dog', topics: ['indieweb', 'personal-site'] },
  { domain: 'rknight.me', feedUrl: 'https://rknight.me/subscribe/posts/rss.xml', title: 'Robb Knight', topics: ['indieweb', 'rss', 'web'] },
  { domain: 'mxb.dev', feedUrl: 'https://mxb.dev/feed.xml', title: 'Max Böck', topics: ['indieweb', 'css', 'web'] },
  { domain: 'sia.codes', feedUrl: 'https://sia.codes/feed/feed.xml', title: 'Sia Karamalegos', topics: ['web-performance', 'eleventy', 'web'] },
  { domain: 'zachleat.com', feedUrl: 'https://www.zachleat.com/web/feed/', title: 'Zach Leatherman', topics: ['eleventy', 'web', 'typography'] },
  { domain: 'heydonworks.com', feedUrl: 'https://heydonworks.com/feed.xml', title: 'Heydon Pickering', topics: ['accessibility', 'css', 'design'] },
  { domain: 'sarahmhigley.com', feedUrl: 'https://sarahmhigley.com/writing/feed.xml', title: 'Sarah Higley', topics: ['accessibility', 'web'] },
  { domain: 'piccalil.li', feedUrl: 'https://piccalil.li/feed.xml', title: 'Piccalilli', topics: ['css', 'design', 'web'] },
  { domain: 'moderncss.dev', feedUrl: 'https://moderncss.dev/feed/', title: 'Modern CSS Solutions', topics: ['css', 'web'] },
  { domain: 'matthiasott.com', feedUrl: 'https://matthiasott.com/articles/feed', title: 'Matthias Ott', topics: ['indieweb', 'design', 'personal-sites'] },
  { domain: 'cassidoo.co', feedUrl: 'https://cassidoo.co/rss.xml', title: 'Cassidy Williams', topics: ['web', 'making', 'software'] },
  { domain: 'jenson.org', feedUrl: 'https://jenson.org/feed/', title: 'Scott Jenson', topics: ['ux', 'design', 'hardware'] },
  { domain: 'aresluna.org', feedUrl: 'https://aresluna.org/main.rss', title: 'Marcin Wichary (Ares Luna)', topics: ['typography', 'keyboards', 'history'] },
  { domain: 'butterick.com', feedUrl: 'https://practicaltypography.com/', title: 'Practical Typography', topics: ['typography', 'design', 'books'] },
  { domain: 'daverupert.com', feedUrl: 'https://daverupert.com/atom.xml', title: 'Dave Rupert', topics: ['web', 'components', 'indieweb'] },
  { domain: 'trentwalton.com', feedUrl: 'https://trentwalton.com/feed.xml', title: 'Trent Walton', topics: ['design', 'typography', 'web'] },
  { domain: 'paulstamatiou.com', feedUrl: 'https://paulstamatiou.com/posts.xml', title: 'Paul Stamatiou', topics: ['design', 'photography', 'web'] },
  { domain: 'inessential.com', feedUrl: 'https://inessential.com/xml/rss.xml', title: 'inessential (Brent Simmons)', topics: ['rss', 'mac', 'indieweb'] },
  { domain: 'manton.org', feedUrl: 'https://www.manton.org/feed.xml', title: 'Manton Reece', topics: ['indieweb', 'microblogging', 'rss'] },
  { domain: 'kickscondor.com', feedUrl: 'https://www.kickscondor.com/feed.xml', title: 'Kicks Condor', topics: ['indieweb', 'smallweb', 'blogrolls'] },
  { domain: 'herman.bearblog.dev', feedUrl: 'https://herman.bearblog.dev/feed/', title: 'Herman Martinus', topics: ['smallweb', 'minimalism', 'blogging'] },
  { domain: 'plural.works', feedUrl: 'https://plural.works/feed.xml', title: 'Plural Works', topics: ['indieweb', 'design'] },
  { domain: 'notebook.wesleyac.com', feedUrl: 'https://notebook.wesleyac.com/atom.xml', title: 'Wesley Aptekar-Cassels', topics: ['smallweb', 'systems', 'essays'] },
  { domain: 'tilde.news', feedUrl: 'https://tilde.news/rss', title: 'tilde.news', topics: ['smallweb', 'tilde', 'unix'] },

  // Craft, Making, Ecology, Science, History, Print & Small Web Culture
  { domain: 'solar.lowtechmagazine.com', feedUrl: 'https://solar.lowtechmagazine.com/feeds/all-en.atom.xml', title: 'Low-Tech Magazine', topics: ['craft', 'ecology', 'solar', 'history'] },
  { domain: 'scopeofwork.net', feedUrl: 'https://www.scopeofwork.net/rss/', title: 'Scope of Work', topics: ['manufacturing', 'materials', 'making'] },
  { domain: 'worksinprogress.co', feedUrl: 'https://worksinprogress.co/feed/', title: 'Works in Progress', topics: ['essays', 'science', 'history'] },
  { domain: 'blog.lostartpress.com', feedUrl: 'https://blog.lostartpress.com/feed/', title: 'Lost Art Press', topics: ['woodworking', 'craft', 'print'] },
  { domain: 'austinkleon.com', feedUrl: 'https://austinkleon.com/feed/', title: 'Austin Kleon', topics: ['craft', 'books', 'collage'] },
  { domain: 'publicdomainreview.org', feedUrl: 'https://publicdomainreview.org/rss.xml', title: 'The Public Domain Review', topics: ['archives', 'history', 'art'] },
  { domain: 'themarginalian.org', feedUrl: 'https://www.themarginalian.org/feed/', title: 'The Marginalian', topics: ['books', 'science', 'art'] },
  { domain: 'ribbonfarm.com', feedUrl: 'https://www.ribbonfarm.com/feed/', title: 'Ribbonfarm', topics: ['essays', 'systems', 'culture'] },
  { domain: 'hundredrabbits.itch.io', feedUrl: 'https://100r.co/links/rss.xml', title: 'Hundred Rabbits', topics: ['permacomputing', 'uxn', 'making'] },
  { domain: '100r.co', feedUrl: 'https://100r.co/links/rss.xml', title: 'Hundred Rabbits (100r)', topics: ['permacomputing', 'tools', 'sailing'] },
  { domain: 'wiki.xxiivv.com', feedUrl: 'https://wiki.xxiivv.com/links/rss.xml', title: 'XXIIVV (Devine Lu Linvega)', topics: ['permacomputing', 'craft', 'smallweb'] },
  { domain: 'permacomputing.net', feedUrl: 'https://permacomputing.net/rss.xml', title: 'Permacomputing', topics: ['permacomputing', 'ecology', 'smallweb'] },
  { domain: 'cheapbotsdonequick.com', feedUrl: 'https://v21.io/rss.xml', title: 'v21 (George Buckenham)', topics: ['games', 'art', 'smallweb'] },
  { domain: 'everest-pipkin.com', feedUrl: 'https://everest-pipkin.com/rss.xml', title: 'Everest Pipkin', topics: ['art', 'ecology', 'tools'] },
  { domain: 'laurel.world', feedUrl: 'https://laurel.world/rss.xml', title: 'Laurel Schwulst', topics: ['web', 'art', 'poetic-web'] },
  { domain: 'thecreativeindependent.com', feedUrl: 'https://thecreativeindependent.com/feed.xml', title: 'The Creative Independent', topics: ['craft', 'art', 'interviews'] },
  { domain: 'are.na', feedUrl: 'https://www.are.na/blog/rss', title: 'Are.na Editorial', topics: ['research', 'curation', 'culture'] },
  { domain: 'solarprotocol.net', feedUrl: 'http://solarprotocol.net/feed.xml', title: 'Solar Protocol', topics: ['ecology', 'solar', 'smallweb'] },
  { domain: 'experimentaljetset.nl', feedUrl: 'https://www.experimentaljetset.nl/rss', title: 'Experimental Jetset', topics: ['design', 'typography', 'print'] },
  { domain: 'c82.net', feedUrl: 'https://www.c82.net/rss.xml', title: 'Nicholas Rougeux (c82)', topics: ['data', 'design', 'archives'] },
  { domain: 'brainpickings.org', feedUrl: 'https://www.themarginalian.org/feed/', title: 'The Marginalian Archive', topics: ['books', 'essays'] },
  { domain: 'aeon.co', feedUrl: 'https://aeon.co/feed.rss', title: 'Aeon', topics: ['philosophy', 'essays', 'science'] },
  { domain: 'quantamagazine.org', feedUrl: 'https://www.quantamagazine.org/feed/', title: 'Quanta Magazine', topics: ['math', 'physics', 'science'] },
  { domain: 'asimov.press', feedUrl: 'https://press.asimov.com/feed', title: 'Asimov Press', topics: ['biology', 'science', 'print'] },
  { domain: 'construction-physics.com', feedUrl: 'https://www.construction-physics.com/feed', title: 'Construction Physics (Brian Potter)', topics: ['engineering', 'architecture', 'manufacturing'] },
  { domain: 'rootsofprogress.org', feedUrl: 'https://blog.rootsofprogress.org/feed', title: 'Roots of Progress', topics: ['history', 'technology', 'essays'] },
  { domain: 'exurbe.com', feedUrl: 'https://www.exurbe.com/feed/', title: 'Ex Urbe (Ada Palmer)', topics: ['history', 'books', 'essays'] },
  { domain: 'acoup.blog', feedUrl: 'https://acoup.blog/feed/', title: 'A Collection of Unmitigated Pedantry', topics: ['history', 'essays'] },
  { domain: 'resobscura.substack.com', feedUrl: 'https://resobscura.substack.com/feed', title: 'Res Obscura (Benjamin Breen)', topics: ['history', 'archives', 'science'] },
  { domain: 'marginalia.nu', feedUrl: 'https://www.marginalia.nu/log/index.xml', title: 'Marginalia Search Log (Viktor Lofgren)', topics: ['search', 'smallweb', 'software'] },
  { domain: 'blog.kagi.com', feedUrl: 'https://blog.kagi.com/rss.xml', title: 'Kagi Blog', topics: ['search', 'smallweb', 'web'] },
  { domain: 'alexwlchan.net', feedUrl: 'https://alexwlchan.net/atom.xml', title: 'alexwlchan', topics: ['python', 'archives', 'personal-site'] },
  { domain: 'evanhahn.com', feedUrl: 'https://evanhahn.com/blog/index.xml', title: 'Evan Hahn', topics: ['software', 'javascript', 'smallweb'] },
  { domain: 'blog.plover.com', feedUrl: 'https://blog.plover.com/index.atom', title: 'The Universe of Discourse (Mark Dominus)', topics: ['math', 'software', 'essays'] },
  { domain: 'ncase.me', feedUrl: 'https://blog.ncase.me/rss/', title: 'Nicky Case', topics: ['explainers', 'games', 'design'] },
  { domain: 'redblobgames.com', feedUrl: 'https://www.redblobgames.com/blog/posts.xml', title: 'Red Blob Games (Amit Patel)', topics: ['algorithms', 'games', 'explainers'] },
  { domain: 'acko.net', feedUrl: 'https://acko.net/atom.xml', title: 'Acko.net (Steven Wittens)', topics: ['graphics', 'math', 'web'] },
  { domain: 'iquilezles.org', feedUrl: 'https://iquilezles.org/rss.xml', title: 'Inigo Quilez', topics: ['shaders', 'graphics', 'math'] },
  { domain: 'loup-vaillant.fr', feedUrl: 'https://loup-vaillant.fr/rss.xml', title: 'Loup Vaillant', topics: ['cryptography', 'c', 'software'] },
  { domain: 'brandur.org', feedUrl: 'https://brandur.org/articles.atom', title: 'Brandur Leach', topics: ['postgres', 'systems', 'photography'] },
  { domain: 'craigkerstiens.com', feedUrl: 'https://www.craigkerstiens.com/index.xml', title: 'Craig Kerstiens', topics: ['postgres', 'databases'] },
  { domain: 'sivers.org', feedUrl: 'https://sive.rs/en.atom', title: 'Derek Sivers', topics: ['essays', 'books', 'music'] },
  { domain: 'sive.rs', feedUrl: 'https://sive.rs/en.atom', title: 'Derek Sivers', topics: ['essays', 'books', 'smallweb'] },
  { domain: 'robinsloan.com', feedUrl: 'https://www.robinsloan.com/feed.xml', title: 'Robin Sloan', topics: ['books', 'media', 'craft', 'olive-oil'] },
  { domain: 'kellanem.com', feedUrl: 'https://kellanem.com/notes/rss.xml', title: 'Kellan Elliott-McCrea', topics: ['engineering', 'leadership', 'books'] },
  { domain: 'lethain.com', feedUrl: 'https://lethain.com/feeds/', title: 'Irrational Exuberance (Will Larson)', topics: ['engineering', 'systems'] },
  { domain: 'staysaasy.com', feedUrl: 'https://staysaasy.com/feed.xml', title: 'Stay SaaSy', topics: ['engineering', 'management'] },
  { domain: 'kalzumeus.com', feedUrl: 'https://www.kalzumeus.com/feed/articles/', title: 'Kalzumeus (Patrick McKenzie)', topics: ['business', 'software', 'essays'] },
  { domain: 'bitsaboutmoney.com', feedUrl: 'https://www.bitsaboutmoney.com/archive/rss/', title: 'Bits about Money', topics: ['finance', 'infrastructure', 'essays'] },
  { domain: 'ben-evans.com', feedUrl: 'https://www.ben-evans.com/benedictevans?format=rss', title: 'Benedict Evans', topics: ['technology', 'strategy'] },
  { domain: 'stratechery.com', feedUrl: 'https://stratechery.com/feed/', title: 'Stratechery', topics: ['technology', 'media'] },
  { domain: 'danco.substack.com', feedUrl: 'https://danco.substack.com/feed', title: 'Alex Danco', topics: ['essays', 'technology'] },
  { domain: 'nadia.xyz', feedUrl: 'https://nadia.xyz/rss.xml', title: 'Nadia Asparouhova', topics: ['open-source', 'essays', 'culture'] },
  { domain: 'subconscious.substack.com', feedUrl: 'https://subconscious.substack.com/feed', title: 'Subconscious (Gordon Brander)', topics: ['tools-for-thought', 'systems', 'essays'] },
  { domain: 'inkandswitch.com', feedUrl: 'https://www.inkandswitch.com/index.xml', title: 'Ink & Switch', topics: ['local-first', 'research', 'tools-for-thought'] },
  { domain: 'geoffreylitt.com', feedUrl: 'https://www.geoffreylitt.com/feed.xml', title: 'Geoffrey Litt', topics: ['malleable-software', 'local-first', 'research'] },
  { domain: 'andymatuschak.org', feedUrl: 'https://andymatuschak.org/feed.xml', title: 'Andy Matuschak', topics: ['tools-for-thought', 'books', 'research'] },
  { domain: 'worrydream.com', feedUrl: 'https://worrydream.com/rss.xml', title: 'Bret Victor (Worrydream)', topics: ['interfaces', 'design', 'computing'] },
  { domain: 'dynamicland.org', feedUrl: 'https://dynamicland.org/feed.xml', title: 'Dynamicland', topics: ['communal-computing', 'design'] },
  { domain: 'folk.computer', feedUrl: 'https://folk.computer/rss.xml', title: 'Folk Computer', topics: ['communal-computing', 'hardware', 'craft'] },
  { domain: 'malleable.systems', feedUrl: 'https://malleable.systems/index.xml', title: 'Malleable Systems Collective', topics: ['malleable-software', 'indieweb'] },
  { domain: 'localfirstweb.dev', feedUrl: 'https://localfirstweb.dev/feed.xml', title: 'Local-First Web', topics: ['local-first', 'software'] },
];

export function normalizeSmallWebDomain(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
    if (!host || !host.includes('.')) return null;
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host.endsWith('.invalid')
    ) {
      return null;
    }
    return host;
  } catch {
    return null;
  }
}

function buildBundledSeedMap(): Map<string, SmallWebEntry> {
  const byDomain = new Map<string, SmallWebEntry>();

  const register = (entry: SmallWebEntry) => {
    const existing = byDomain.get(entry.domain);
    if (!existing) {
      byDomain.set(entry.domain, entry);
    } else {
      // Enrich missing title/description/topics without overwriting existing canonical feedUrl
      if (!existing.title && entry.title) existing.title = entry.title;
      if (!existing.description && entry.description) existing.description = entry.description;
      if ((!existing.topics || existing.topics.length === 0) && entry.topics?.length) {
        existing.topics = entry.topics;
      }
    }
  };

  for (const seed of CURATED_SMALLWEB_SEEDS) {
    const domain = normalizeSmallWebDomain(seed.domain);
    if (!domain) continue;
    register({
      domain,
      feedUrl: seed.feedUrl,
      title: seed.title,
      source: 'kagi-smallweb',
      description: seed.description ?? null,
      topics: seed.topics ?? [],
    });
  }

  for (const dir of indieDirectory as IndieDirectoryEntry[]) {
    const domain = normalizeSmallWebDomain(dir.siteUrl) || normalizeSmallWebDomain(dir.url);
    if (!domain) continue;
    register({
      domain,
      feedUrl: dir.url,
      title: dir.title,
      source: 'kagi-smallweb',
      description: dir.description,
      topics: dir.topics,
    });
  }

  return byDomain;
}

const BUNDLED_SMALLWEB_MAP = buildBundledSeedMap();

export function getBundledSmallWebEntries(): SmallWebEntry[] {
  return Array.from(BUNDLED_SMALLWEB_MAP.values());
}

function parseSmallWebTxt(rawText: string): Array<{ domain: string; feedUrl: string; title: string | null }> {
  const seen = new Map<string, { domain: string; feedUrl: string; title: string | null }>();
  const lines = rawText.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (!/^https?:\/\//i.test(line)) continue;

    let parsed: URL;
    try {
      parsed = new URL(line);
    } catch {
      continue;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') continue;

    const domain = normalizeSmallWebDomain(parsed.hostname);
    if (!domain || seen.has(domain)) continue;

    const bundled = BUNDLED_SMALLWEB_MAP.get(domain);
    seen.set(domain, {
      domain,
      feedUrl: parsed.toString(),
      title: bundled?.title ?? null,
    });
  }

  return Array.from(seen.values());
}

async function batchUpsertSmallWebRows(
  rows: Array<{ domain: string; feedUrl: string; title: string | null; source: string }>,
  shouldStop: () => boolean = () => false
): Promise<number> {
  if (rows.length === 0) return 0;
  const syncedAtIso = new Date().toISOString();
  let written = 0;

  for (let i = 0; i < rows.length; i += UPSERT_CHUNK_SIZE) {
    if (shouldStop()) break;
    const chunk = rows.slice(i, i + UPSERT_CHUNK_SIZE);

    await prisma.$transaction(
      async tx => {
        for (let j = 0; j < chunk.length; j += SQLITE_SUB_BATCH_SIZE) {
          const batch = chunk.slice(j, j + SQLITE_SUB_BATCH_SIZE);
          const placeholders = batch.map(() => '(?, ?, ?, ?, ?)').join(', ');
          const params: Array<string | null> = [];
          for (const row of batch) {
            params.push(row.domain, row.feedUrl, row.title, row.source, syncedAtIso);
          }
          await tx.$executeRawUnsafe(
            `INSERT INTO "smallweb_domains" ("domain", "feedUrl", "title", "source", "syncedAt")
             VALUES ${placeholders}
             ON CONFLICT("domain") DO UPDATE SET
               "feedUrl" = excluded."feedUrl",
               "title" = COALESCE(excluded."title", "smallweb_domains"."title"),
               "source" = excluded."source",
               "syncedAt" = excluded."syncedAt"`,
            ...params
          );
        }
      },
      { maxWait: 10_000, timeout: 30_000 }
    );

    written += chunk.length;

    // Yield between 500-row chunks so SQLite write locks never starve HTTP requests
    if (i + UPSERT_CHUNK_SIZE < rows.length) {
      await new Promise<void>(resolve => {
        const t = setTimeout(resolve, 25);
        t.unref?.();
      });
    }
  }

  return written;
}

export interface SmallWebSyncResult {
  synced: number;
  source: 'remote' | 'bundled';
  total: number;
}

let syncRunning = false;
let syncStopRequested = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Refresh the Kagi Small Web domain table from the public smallweb.txt list via safeFetch.
 * Non-blocking and resilient: falls back cleanly to the bundled offline seed when offline,
 * in NODE_ENV=test, or in DEMO_MODE.
 */
export async function syncSmallWebDomains(options?: {
  forceRemote?: boolean;
}): Promise<SmallWebSyncResult> {
  const skipRemote = !options?.forceRemote && (env.NODE_ENV === 'test' || env.DEMO_MODE);

  if (!skipRemote) {
    try {
      const response = await safeFetch(KAGI_SMALLWEB_FEED_LIST_URL, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/plain, */*',
        },
        timeoutMs: SYNC_FETCH_TIMEOUT_MS,
        maxBytes: SYNC_MAX_BYTES,
      });

      if (response.ok) {
        const text = await response.text();
        const parsed = parseSmallWebTxt(text);
        if (parsed.length > 0) {
          // Merge bundled entries that might not appear verbatim in smallweb.txt
          const merged = new Map<
            string,
            { domain: string; feedUrl: string; title: string | null; source: string }
          >();
          for (const item of parsed) {
            merged.set(item.domain, {
              domain: item.domain,
              feedUrl: item.feedUrl,
              title: item.title,
              source: 'kagi-smallweb',
            });
          }
          for (const seed of BUNDLED_SMALLWEB_MAP.values()) {
            if (!merged.has(seed.domain)) {
              merged.set(seed.domain, {
                domain: seed.domain,
                feedUrl: seed.feedUrl,
                title: seed.title,
                source: 'kagi-smallweb-seed',
              });
            }
          }

          const rows = Array.from(merged.values());
          const synced = await batchUpsertSmallWebRows(rows, () => syncStopRequested);
          const total = await getSmallWebDomainCount();
          console.log(`🌐 Kagi Small Web index synced (${synced} domains in SQLite)`);
          return { synced, source: 'remote', total };
        }
      }
    } catch (error) {
      console.warn(
        'Kagi Small Web remote sync unavailable; using bundled offline seed:',
        error instanceof Error ? error.message : error
      );
    }
  }

  // Offline / test / demo fallback: keep bundled seed in memory (and seed DB when empty outside DEMO_MODE)
  let synced = 0;
  if (!env.DEMO_MODE) {
    try {
      const existingCount = await prisma.smallWebDomain.count();
      if (existingCount === 0) {
        const seedRows = Array.from(BUNDLED_SMALLWEB_MAP.values()).map(entry => ({
          domain: entry.domain,
          feedUrl: entry.feedUrl,
          title: entry.title,
          source: 'kagi-smallweb-seed',
        }));
        synced = await batchUpsertSmallWebRows(seedRows, () => syncStopRequested);
      }
    } catch {
      // Gracefully continue with in-memory bundled seed if DB is unavailable
    }
  }

  return {
    synced,
    source: 'bundled',
    total: await getSmallWebDomainCount(),
  };
}

/**
 * Batch lookup normalized domains against both SQLite `smallweb_domains` and the bundled offline seed.
 * Matches STRICTLY by exact normalized host (lowercased, stripping ONLY leading `www.`) so sibling
 * subdomains (e.g. `dl.acm.org` vs `m-cacm.acm.org`, `kagi.com` vs `blog.kagi.com`) never bleed through.
 */
export async function lookupSmallWebDomains(
  domains: string[]
): Promise<Map<string, SmallWebEntry>> {
  const result = new Map<string, SmallWebEntry>();
  if (!domains.length) return result;

  const normalizedInputs = new Set<string>();
  for (const raw of domains) {
    const norm = normalizeSmallWebDomain(raw);
    if (norm) normalizedInputs.add(norm);
  }

  if (normalizedInputs.size === 0) return result;

  const dbByDomain = new Map<string, SmallWebEntry>();
  try {
    const dbRows = await prisma.smallWebDomain.findMany({
      where: { domain: { in: Array.from(normalizedInputs) } },
    });
    for (const row of dbRows) {
      const bundled = BUNDLED_SMALLWEB_MAP.get(row.domain);
      dbByDomain.set(row.domain, {
        domain: row.domain,
        feedUrl: row.feedUrl,
        title: row.title || bundled?.title || null,
        source: row.source,
        syncedAt: row.syncedAt.toISOString(),
        description: bundled?.description ?? null,
        topics: bundled?.topics ?? [],
      });
    }
  } catch {
    // Table may not exist in isolated unit tests; fall back cleanly to bundled seed
  }

  for (const norm of normalizedInputs) {
    // Exact normalized host only: DB row -> bundled seed
    const matched = dbByDomain.get(norm) || BUNDLED_SMALLWEB_MAP.get(norm);
    if (matched) {
      result.set(norm, {
        ...matched,
        title: matched.title || null,
      });
    }
  }

  return result;
}

/**
 * Deterministic instant search over both SQLite `smallweb_domains` and the bundled seed/directory.
 */
export async function searchSmallWebDomains(
  query: string,
  limit = 25
): Promise<SmallWebEntry[]> {
  const cappedLimit = Math.max(1, Math.min(100, limit));
  const cleanQuery = (query || '').trim().toLowerCase();
  const tokens = cleanQuery.split(/\s+/).filter(Boolean);

  const candidates = new Map<string, SmallWebEntry>();

  // 1) Always consider bundled seed entries (rich titles, descriptions, topics)
  for (const entry of BUNDLED_SMALLWEB_MAP.values()) {
    candidates.set(entry.domain, entry);
  }

  // 2) Query SQLite smallweb_domains for synced Kagi domains beyond the bundled seed
  try {
    if (tokens.length > 0) {
      const primaryToken = tokens[0];
      const dbMatches = await prisma.smallWebDomain.findMany({
        where: {
          OR: [
            { domain: { contains: primaryToken } },
            { title: { contains: primaryToken } },
          ],
        },
        take: Math.min(200, cappedLimit * 6),
      });
      for (const row of dbMatches) {
        const existing = candidates.get(row.domain);
        candidates.set(row.domain, {
          domain: row.domain,
          feedUrl: row.feedUrl,
          title: row.title || existing?.title || null,
          source: row.source,
          syncedAt: row.syncedAt.toISOString(),
          description: existing?.description ?? null,
          topics: existing?.topics ?? [],
        });
      }
    } else {
      const dbRows = await prisma.smallWebDomain.findMany({
        orderBy: { syncedAt: 'desc' },
        take: cappedLimit,
      });
      for (const row of dbRows) {
        if (!candidates.has(row.domain)) {
          candidates.set(row.domain, {
            domain: row.domain,
            feedUrl: row.feedUrl,
            title: row.title || null,
            source: row.source,
            syncedAt: row.syncedAt.toISOString(),
          });
        }
      }
    }
  } catch {
    // Fall back to bundled entries cleanly if DB is unavailable
  }

  if (tokens.length === 0) {
    return Array.from(candidates.values())
      .sort((a, b) => (a.title || a.domain).localeCompare(b.title || b.domain))
      .slice(0, cappedLimit);
  }

  const scored: Array<{ entry: SmallWebEntry; score: number }> = [];
  for (const entry of candidates.values()) {
    const domainLower = entry.domain.toLowerCase();
    const titleLower = (entry.title || '').toLowerCase();
    const descLower = (entry.description || '').toLowerCase();
    const topicsLower = (entry.topics || []).join(' ').toLowerCase();

    let score = 0;
    if (domainLower === cleanQuery || titleLower === cleanQuery) score += 100;
    else if (domainLower.startsWith(cleanQuery) || titleLower.startsWith(cleanQuery)) score += 60;
    else if (domainLower.includes(cleanQuery) || titleLower.includes(cleanQuery)) score += 40;

    if (descLower.includes(cleanQuery)) score += 20;
    if ((entry.topics || []).some(t => t.toLowerCase() === cleanQuery)) score += 45;

    let matchedTokens = 0;
    for (const token of tokens) {
      let hit = false;
      if (domainLower.includes(token)) {
        score += 18;
        hit = true;
      }
      if (titleLower.includes(token)) {
        score += 20;
        hit = true;
      }
      if ((entry.topics || []).some(t => t.toLowerCase() === token)) {
        score += 22;
        hit = true;
      } else if (topicsLower.includes(token)) {
        score += 12;
        hit = true;
      }
      if (descLower.includes(token)) {
        score += 8;
        hit = true;
      }
      if (hit) matchedTokens++;
    }

    if (tokens.length > 1 && matchedTokens === tokens.length) {
      score += 15;
    }

    if (score > 0) {
      scored.push({
        entry: {
          ...entry,
          title: entry.title || null,
        },
        score,
      });
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (a.entry.title || a.entry.domain).localeCompare(b.entry.title || b.entry.domain) ||
      a.entry.domain.localeCompare(b.entry.domain)
  );

  return scored.slice(0, cappedLimit).map(s => s.entry);
}

/**
 * Total count of known Kagi Small Web domains (max of DB rows and bundled offline seed).
 */
export async function getSmallWebDomainCount(): Promise<number> {
  try {
    const dbCount = await prisma.smallWebDomain.count();
    if (dbCount > BUNDLED_SMALLWEB_MAP.size) return dbCount;
    if (dbCount === 0) return BUNDLED_SMALLWEB_MAP.size;

    // Count distinct union when DB holds a small custom subset (e.g. unit tests)
    const rows = await prisma.smallWebDomain.findMany({ select: { domain: true } });
    let extra = 0;
    for (const r of rows) {
      if (!BUNDLED_SMALLWEB_MAP.has(r.domain)) extra++;
    }
    return BUNDLED_SMALLWEB_MAP.size + extra;
  } catch {
    return BUNDLED_SMALLWEB_MAP.size;
  }
}

export function stopSmallWebSync(): void {
  syncStopRequested = true;
  if (syncTimer) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
}

function scheduleNextSmallWebRun(delayMs: number): void {
  if (syncStopRequested) return;
  syncTimer = setTimeout(() => {
    syncTimer = null;
    if (syncStopRequested) return;
    void runScheduledSmallWebSync();
  }, delayMs);
  syncTimer.unref?.();
}

async function runScheduledSmallWebSync(): Promise<void> {
  if (syncRunning || syncStopRequested) return;
  syncRunning = true;
  try {
    // Only hit remote if table is small or last sync is older than 24h
    let shouldSyncRemote = true;
    try {
      const [count, latest] = await Promise.all([
        prisma.smallWebDomain.count(),
        prisma.smallWebDomain.findFirst({
          where: { source: 'kagi-smallweb' },
          orderBy: { syncedAt: 'desc' },
          select: { syncedAt: true },
        }),
      ]);
      if (
        count >= 500 &&
        latest &&
        Date.now() - latest.syncedAt.getTime() < SYNC_INTERVAL_MS
      ) {
        shouldSyncRemote = false;
      }
    } catch {
      // Proceed to sync
    }

    if (shouldSyncRemote) {
      await syncSmallWebDomains();
    }
  } catch (error) {
    console.warn('Scheduled Kagi Small Web sync warning:', error instanceof Error ? error.message : error);
  } finally {
    syncRunning = false;
    if (!syncStopRequested && env.NODE_ENV !== 'test' && !env.DEMO_MODE) {
      scheduleNextSmallWebRun(SYNC_INTERVAL_MS);
    }
  }
}

/**
 * Start non-blocking background Kagi Small Web sync after server startup.
 * Skips remote fetches when NODE_ENV === 'test' or DEMO_MODE is enabled.
 */
export function startSmallWebSync(initialDelayMs = DEFAULT_INITIAL_DELAY_MS): void {
  if (env.NODE_ENV === 'test' || env.DEMO_MODE) {
    return;
  }
  syncStopRequested = false;
  if (syncTimer || syncRunning) return;
  scheduleNextSmallWebRun(Math.max(0, initialDelayMs));
}
