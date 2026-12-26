// Test data for scenarios/student-feedback.cjs: four users (password local-pass-1), three feeds, 67 articles
// spread over Today / Recent / Fading, and comments with and without quoted passages on the newest article.
// Never run against a real database. Point DATABASE_URL at a fresh, migrated, throwaway sqlite file:
// DATABASE_URL=file:/tmp/x.db npx prisma migrate deploy && DATABASE_URL=file:/tmp/x.db node scripts/scenarios/student-feedback-seed.cjs
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const prisma = new PrismaClient();
const HOUR = 3600 * 1000;

const BODY = (n) => `
<p>Field note ${n}. The workshop opened at seven and the first batch of boards came off the line before the coffee was done. Nobody had planned for the fixtures to hold, but they held.</p><p>What surprised the crew was how little the schedule mattered once the parts were in hand. A plan is a guess about the future, and the future had other ideas that morning.</p>
<p>By noon the question had changed. It was no longer whether the design worked, it was whether anyone would want a second one. That is a different kind of test, and it does not have a pass mark.</p>
<h2>What the numbers left out</h2>
<p>The yield figure looked fine on the sheet. It said nothing about the two people who stayed late to rework the corner joints by hand, or about why the joints needed it. Counting is easy. Knowing what you failed to count is the job.</p>
<p>They shipped eleven units. The twelfth is still on the bench, and it is the one everybody keeps walking over to look at.</p>
<p>Closing thought for note ${n}: build the small thing first, show it to one person who owes you nothing, and listen to what they do rather than what they say.</p>`;

async function main() {
  const password = await bcrypt.hash('local-pass-1', 10);
  const mk = (username, displayName, isAdmin = false) => prisma.user.create({ data: {
    username, email: `${username}@example.test`, password, displayName, isAdmin, role: isAdmin ? 'admin' : 'user',
    hasSeenWelcomeTour: true, hasSeenMastodonFeature: true, firstLoginAt: new Date(),
  }});
  const jay = await mk('jaytest', 'Jay Test', true);
  const maya = await mk('maya', 'Maya Okafor');
  const sam = await mk('sam', 'Sam Lindqvist');
  await mk('newbie', 'New Reader'); // no feeds: for the empty state

  const feeds = [];
  for (const [i, title] of ['Bench Notes', 'The Slow Web', 'Shop Floor Weekly'].entries()) {
    feeds.push(await prisma.feed.create({ data: { url: `https://feeds.example.invalid/${i}.xml`, title, siteUrl: `https://example.invalid/${i}`, lastFetchedAt: new Date(), lastSuccessAt: new Date() } }));
  }
  for (const user of [jay, maya, sam]) for (const feed of feeds) {
    await prisma.subscription.create({ data: { userId: user.id, feedId: feed.id } });
  }

  const articles = [];
  let n = 0;
  const add = async (ageHours, label) => {
    n += 1;
    const at = new Date(Date.now() - ageHours * HOUR);
    const feed = feeds[n % feeds.length];
    articles.push(await prisma.article.create({ data: {
      feedId: feed.id, guid: `seed-${n}`, url: `https://example.invalid/post/${n}`,
      title: `${label} ${String(n).padStart(2, '0')}: what the twelfth unit taught the bench`,
      author: 'R. Castellanos', content: BODY(n), excerpt: `Field note ${n}. The workshop opened at seven and the first batch of boards came off the line before the coffee was done.`,
      publishedAt: at, createdAt: at,
    }}));
  };
  for (let i = 0; i < 45; i++) await add(1 + (i * 22) / 45, 'Today');
  for (let i = 0; i < 12; i++) await add(26 + i * 1.5, 'Recent');
  for (let i = 0; i < 10; i++) await add(60 + i * 10, 'Fading');

  const target = articles[0];
  const c = (user, content, quote, minsAgo) => prisma.comment.create({ data: {
    userId: user.id, articleId: target.id, content, quote: quote || null, createdAt: new Date(Date.now() - minsAgo * 60000),
  }});
  await c(maya, 'This one is worth the whole read. Reminds me of the kiln project last spring.', null, 300);
  await c(maya, 'This is the line I keep coming back to. We planned our pop-up for weeks and the plan was wrong by 9am.', 'A plan is a guess about the future, and the future had other ideas that morning.', 200);
  await c(sam, 'Same. Our schedule lasted about an hour.', 'how little the schedule mattered once the parts were in hand', 180);
  // Crosses a paragraph boundary that has no whitespace between the tags
  await c(sam, 'The hinge of the whole piece is right here, between these two paragraphs.', 'but they held.\n\nWhat surprised the crew', 120);
  await c(maya, 'Who were the two people? That is the story I want.', 'Knowing what you failed to count is the job.', 90);
  // The article was edited after this was written: the quote no longer exists in it
  await c(sam, 'I disagree with this framing, honestly.', 'This sentence was removed from the article in a later edit.', 60);

  await prisma.share.create({ data: { userId: maya.id, articleId: articles[3].id, note: 'Read this before Thursday.', createdAt: new Date(Date.now() - 5 * HOUR) } });
  for (const a of [articles[1], articles[50]]) await prisma.like.create({ data: { userId: jay.id, articleId: a.id } });
  console.log(JSON.stringify({ users: 4, feeds: feeds.length, articles: articles.length, target: target.id }));
}
main().then(() => prisma.$disconnect()).catch((e) => { console.error(e); process.exit(1); });
