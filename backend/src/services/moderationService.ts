import { prisma } from '../config/database';

// Blocks are mutual for interactions. Public content is still public when signed out.
export async function excludedUsers(userId: string): Promise<string[]> {
  const blocks = await prisma.userBlock.findMany({ where: { OR: [{ userId }, { blockedUserId: userId }] } });
  const suspended = await prisma.user.findMany({ where: { suspended: true }, select: { id: true } });
  return [...new Set([...blocks.map(block => block.userId === userId ? block.blockedUserId : block.userId), ...suspended.map(user => user.id)])];
}
