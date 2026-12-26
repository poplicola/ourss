// Extra test data for scenarios/welcome.cjs. Run after student-feedback-seed.cjs on the same throwaway
// database: adds two unused invite codes (one for the desktop pass, one for the phone pass), a second share so
// Friends has more than one row, and a member with a bio.
// Never run against a real database.
// DATABASE_URL=file:/tmp/x.db node scripts/scenarios/welcome-seed.cjs
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

async function main() {
  const admin = await prisma.user.findUniqueOrThrow({ where: { username: 'jaytest' } });
  const sam = await prisma.user.findUniqueOrThrow({ where: { username: 'sam' } });
  await prisma.user.update({ where: { id: sam.id }, data: { bio: 'Runs the wood shop. Reads about joinery and slow software.' } });
  for (const code of ['WELCOME-DESKTOP-1', 'WELCOME-PHONE-1']) {
    await prisma.inviteCode.create({ data: { code, createdById: admin.id } });
  }
  const article = await prisma.article.findFirstOrThrow({ orderBy: { publishedAt: 'desc' }, skip: 6 });
  await prisma.share.create({ data: { userId: sam.id, articleId: article.id, note: 'The part about the twelfth unit is the whole argument.' } });
  console.log(JSON.stringify({ invites: 2, sharedArticle: article.id }));
}
main().then(() => prisma.$disconnect()).catch((e) => { console.error(e); process.exit(1); });
