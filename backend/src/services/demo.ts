/**
 * Demo mode (DEMO_MODE=true): a read-only community of invented people that
 * anyone can walk into without an account. It backs the "try it" link on the
 * hosting page. Never turn it on for a community with real members.
 */
import { Request, Response, NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { hashPassword } from '../utils/auth';
import crypto from 'crypto';

export const DEMO_GUEST = 'guest';
const SEEDED_KEY = 'demo_seeded';
const READ_ONLY = 'This is a read-only demo, so nothing here can be changed. Start your own community to comment, share and add feeds.';

// Sign-in plumbing the guest session needs, plus read-only feed preview and external article reader
const REAL = [/^\/auth\/(demo|refresh|logout)$/, /^\/discover\/(preview|read-article)$/];
// Things the reader does on its own as you browse (mark read, like, dismiss).
// They answer "done" without saving, so one visitor can't empty the demo for the next.
const QUIET = [
  /^\/articles\/[^/]+\/(state|read|like|star)$/,
  /^\/articles\/mark-(read|unread)$/,
  /^\/notifications\/([^/]+\/read|mark-all-read)$/,
  /^\/announcements\/[^/]+\/dismiss$/,
  /^\/auth\/(welcome-tour|mastodon-feature)-seen$/,
  /^\/push\/(register|unregister)$/,
];
// Reads that are costly or meant for owners
const CLOSED = [/^\/(export|admin|account)(\/|$)/];

/** Mounted on /api. Lets reads through and turns every change away. */
export function demoGuard(req: Request, res: Response, next: NextFunction): void {
  const path = req.path.toLowerCase();
  if (CLOSED.some(rule => rule.test(path))) {
    res.status(403).json({ error: READ_ONLY, code: 'DEMO_READ_ONLY' });
    return;
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || REAL.some(rule => rule.test(path))) {
    next();
    return;
  }
  if (QUIET.some(rule => rule.test(path))) {
    res.status(204).send();
    return;
  }
  res.status(403).json({ error: READ_ONLY, code: 'DEMO_READ_ONLY' });
}

/**
 * Fills an empty database with the demo community. Refuses to start on a
 * database that has accounts it did not create, so a stray DEMO_MODE=true can
 * never expose a real community.
 */
export async function prepareDemoDatabase(): Promise<void> {
  const users = await prisma.user.count();
  if (users === 0) {
    // One transaction: a start that dies partway leaves an empty database to
    // seed again, never a half-built community that the check below refuses.
    const password = await hashPassword(crypto.randomBytes(24).toString('hex'));
    await prisma.$transaction(async (tx) => {
      await seedDemoCommunity(tx, password);
      await tx.setting.create({ data: { key: SEEDED_KEY, value: new Date().toISOString() } });
    }, { timeout: 60000 });
    console.log('🎪 Demo mode: seeded the demo community');
    return;
  }
  const seeded = await prisma.setting.findUnique({ where: { key: SEEDED_KEY } });
  if (!seeded) {
    throw new Error('DEMO_MODE is on but this database holds accounts the demo did not create. Refusing to start.');
  }
  console.log('🎪 Demo mode: using the existing demo community');
}

const HOUR = 3600 * 1000;

const FEATURE = `
<p>The repair cafe meets on the second Saturday of the month in the back room of the library. There is a sign-in sheet, a box of donated screwdrivers, and a rule that you stay with your broken thing while somebody helps you fix it.</p>
<p>That rule is the whole design. Nobody drops off a toaster and comes back at four. You sit down next to a retired machinist and hold the flashlight, and by the end you know what a thermal fuse is and roughly where yours went wrong.</p>
<p>Last month eleven things came in and seven went home working. The other four went home understood, which the regulars count as a result. A lamp that can't be saved is still a lamp its owner can now explain.</p>
<h2>What the tally misses</h2>
<p>The library keeps a tally because the county asks for one. It records items, repairs and pounds kept out of the landfill. It has no column for the teenager who came in with a cracked phone and stayed three hours to help with other people's radios.</p>
<p>A town is mostly made of rooms like this one. They are cheap to run and hard to start, and they last as long as somebody keeps unlocking the door on the second Saturday.</p>
<p>The machinist says he comes for the coffee. He has brought his own soldering iron every month for six years.</p>`;

const body = (lead: string) => `
<p>${lead}</p>
<p>The first version took a weekend and most of it was wrong. That turned out to be useful, because the wrong parts were easy to see once they were sitting on the table in front of everyone.</p>
<p>We kept the pieces that people picked up without being asked, and we threw away the pieces we had to explain twice. It is a blunt test and it has not failed us yet.</p>
<h2>Second pass</h2>
<p>The second pass was slower. We changed one thing at a time and wrote down what happened, which is tedious, and which is also the only reason we can say why the current one works.</p>
<p>There is a third pass coming. It will be smaller than this one.</p>`;

const FEEDS = ['Bench Notes', 'The Slow Web', 'Common Rooms', 'Kiln Diary', 'Small Presses Weekly', 'Field & Fen'];
// [feed index, hours ago, title, author, excerpt]
const ARTICLES: [number, number, string, string, string][] = [
  [2, 2, 'The repair cafe has one rule, and it is the whole design', 'Ines Varga', 'You stay with your broken thing while somebody helps you fix it. Everything else follows from that.'],
  [0, 3, 'A jig is a decision you only make once', 'R. Castellanos', 'Forty identical cuts, and the fence did the remembering so nobody else had to.'],
  [1, 4, 'Blogrolls are back, and they are better than search', 'Dahlia Reyes', 'A list of sites kept by a person you trust still beats ten pages of results.'],
  [3, 6, 'Ash glaze, third firing: finally the green we wanted', 'Tomasz Bell', 'Two failures and a kiln log later, the celadon came out the color of pond water in March.'],
  [4, 7, 'Why a 300-copy print run is the right size', 'Nora Whitlock', 'Small enough to carry to the post office, large enough to find the readers who were looking for it.'],
  [5, 9, 'The marsh in November: what stays when the birds leave', 'Owen Achterberg', 'Muskrat lodges, seed heads, and a great blue heron that has decided not to go anywhere.'],
  [1, 11, 'Your website can be a room, not a billboard', 'Dahlia Reyes', 'Put a chair in it. Tell people what you are reading. Leave the door open.'],
  [0, 13, 'Sharpening is most of the job', 'R. Castellanos', 'The apprentice asked when we would start building. We had started an hour ago, at the stones.'],
  [2, 16, 'How a seed library survives its first winter', 'Ines Varga', 'Envelopes, a card catalog, and one volunteer who answers every email.'],
  [3, 19, 'Notes on throwing large: twelve pounds and a stiff back', 'Tomasz Bell', 'Center low, pull slow, and stop before the clay tells you to.'],
  [4, 21, 'Letterpress is slow on purpose', 'Nora Whitlock', 'Setting a page by hand gives you a long time to decide whether the sentence deserves it.'],
  [5, 30, 'Counting owls by ear', 'Owen Achterberg', 'Three nights, two thermoses, eleven barred owls and one argument about a screech.'],
  [1, 34, 'RSS never left. We just stopped looking at it', 'Dahlia Reyes', 'The feeds kept publishing the whole time. All it takes is a reader and a few friends.'],
  [0, 40, 'The workbench you build is the first project', 'R. Castellanos', 'It will be too tall or too short, and you will know why by the second week.'],
  [2, 52, 'A tool library needs a late fee nobody pays', 'Ines Varga', 'The fee is a dollar. Its job is to give people a reason to say sorry and bring the ladder back.'],
  [4, 70, 'What a zine fair teaches you about distribution', 'Nora Whitlock', 'One folding table, forty conversations, and a mailing list written in pencil.'],
  [3, 96, 'Reclaiming clay: the bucket in the corner', 'Tomasz Bell', 'Every trimmed scrap goes back in. The bucket is ugly and it is the most valuable thing in the studio.'],
  [5, 120, 'First ice on the fen', 'Owen Achterberg', 'Thin as a windowpane at the edges, and already written on by something with small feet.'],
];

/** Every person, feed and article here is invented. Dates are set relative to now. */
/** Nobody signs in with a password in demo mode, so every account shares one random hash. */
async function seedDemoCommunity(db: Prisma.TransactionClient, password: string): Promise<void> {
  const person = (username: string, displayName: string) => db.user.create({ data: {
    username, email: `${username}@example.test`, password, displayName,
    hasSeenWelcomeTour: true, hasSeenMastodonFeature: true, firstLoginAt: new Date(),
  } });
  const guest = await person(DEMO_GUEST, 'You (guest)');
  const june = await person('june', 'June Park');
  const maya = await person('maya', 'Maya Okafor');
  const sam = await person('sam', 'Sam Lindqvist');
  const theo = await person('theo', 'Theo Brandt');

  const feeds = [];
  for (const [i, title] of FEEDS.entries()) {
    feeds.push(await db.feed.create({ data: {
      url: `https://feeds.example.invalid/${i}.xml`, title, siteUrl: `https://example.invalid/${i}`,
      lastFetchedAt: new Date(), lastSuccessAt: new Date(),
    } }));
  }
  for (const user of [guest, june, maya, sam, theo]) {
    for (const feed of feeds) await db.subscription.create({ data: { userId: user.id, feedId: feed.id } });
  }

  const articles = [];
  for (const [i, [feedIndex, age, title, author, excerpt]] of ARTICLES.entries()) {
    const at = new Date(Date.now() - age * HOUR);
    articles.push(await db.article.create({ data: {
      feedId: feeds[feedIndex].id, guid: `demo-${i}`, url: `https://example.invalid/post/${i}`, title, author,
      content: i === 0 ? FEATURE : body(excerpt), excerpt, publishedAt: at, createdAt: at,
    } }));
  }

  const comment = (user: { id: string }, article: { id: string }, content: string, quote: string | null, minsAgo: number, parentId?: string) =>
    db.comment.create({ data: {
      userId: user.id, articleId: article.id, content, quote, parentId: parentId ?? null,
      createdAt: new Date(Date.now() - minsAgo * 60000),
    } });
  const first = articles[0];
  const rule = await comment(maya, first, 'This is why the bike co-op works and the drop-off shop down the street closed.', 'You sit down next to a retired machinist and hold the flashlight', 95);
  await comment(sam, first, 'We should steal this for the makerspace. No drop-offs.', null, 80, rule.id);
  await comment(june, first, 'Agreed. I can ask the library about the back room.', null, 62, rule.id);
  const tally = await comment(theo, first, 'Every grant report I have written has this exact hole in it.', 'It has no column for the teenager who came in with a cracked phone', 50);
  await comment(maya, first, 'Put him in the narrative section. Funders read those.', null, 41, tally.id);
  const iron = await comment(sam, first, 'Six years of bringing his own iron. That is the whole piece.', 'He has brought his own soldering iron every month for six years.', 20);
  await comment(theo, articles[2], 'Starting one this weekend. Send me your five.', null, 150);
  const chair = await comment(maya, articles[6], 'Put a chair in it. I love that.', 'Put a chair in it.', 260);

  const share = (user: { id: string }, article: { id: string }, note: string | null, hoursAgo: number) =>
    db.share.create({ data: { userId: user.id, articleId: article.id, note, createdAt: new Date(Date.now() - hoursAgo * HOUR) } });
  await share(maya, articles[4], 'Read this before the print meeting on Thursday.', 3);
  await share(sam, articles[12], 'For everyone who asked what an RSS reader is.', 6);
  await share(theo, articles[8], null, 20);

  const likes: [{ id: string }, number][] = [[june, 3], [june, 1], [maya, 0], [sam, 0], [theo, 0], [maya, 5], [sam, 3]];
  for (const [user, index] of likes) await db.like.create({ data: { userId: user.id, articleId: articles[index].id } });
  for (const index of [9, 10, 13]) await db.readArticle.create({ data: { userId: guest.id, articleId: articles[index].id } });

  // What the bell looks like when friends are talking about things you read
  await db.notification.create({ data: {
    userId: guest.id, fromUserId: sam.id, type: 'comment_on_read', commentId: iron.id,
    content: `sam commented on an article you read: "${first.title}"`, createdAt: new Date(Date.now() - 20 * 60000),
  } });
  await db.notification.create({ data: {
    userId: guest.id, fromUserId: maya.id, type: 'comment_on_read', commentId: chair.id,
    content: `maya commented on an article you read: "${articles[6].title}"`, createdAt: new Date(Date.now() - 260 * 60000),
  } });
}
