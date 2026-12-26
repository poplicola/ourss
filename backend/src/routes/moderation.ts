import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { prisma } from '../config/database';
import { authenticate } from '../middleware/auth';
import { io } from '../index';
import rateLimit from 'express-rate-limit';

const asyncRoute = (handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction): void => { void Promise.resolve(handler(req, res, next)).catch(next); };
const router = Router();
router.use(authenticate);
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
const moderator = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user?.isAdmin && req.user?.role !== 'moderator') { res.status(403).json({ error: 'Moderator access required' }); return; }
  next();
};
router.get('/blocks', asyncRoute(async (req: Request, res: Response) => {
  const blocks = await prisma.userBlock.findMany({ where: { userId: req.user!.userId }, orderBy: { createdAt: 'desc' } });
  const users = await prisma.user.findMany({ where: { id: { in: blocks.map(block => block.blockedUserId) } }, select: { id: true, username: true, displayName: true } });
  res.json({ blocks: blocks.map(block => ({ ...block, user: users.find(user => user.id === block.blockedUserId) })) });
}));
router.put('/blocks/:id', asyncRoute(async (req: Request, res: Response): Promise<void> => {
  const userId = req.user!.userId; const blockedUserId = req.params.id;
  if (userId === blockedUserId || !await prisma.user.findUnique({ where: { id: blockedUserId } })) {
    res.status(400).json({ error: 'Choose another community member' }); return;
  }
  await prisma.$transaction([
    prisma.userBlock.upsert({ where: { userId_blockedUserId: { userId, blockedUserId } }, create: { userId, blockedUserId }, update: {} }),
    prisma.friendship.deleteMany({ where: { OR: [{ followerId: userId, followingId: blockedUserId }, { followerId: blockedUserId, followingId: userId }] } }),
    prisma.notification.deleteMany({ where: { OR: [{ userId, fromUserId: blockedUserId }, { userId: blockedUserId, fromUserId: userId }] } }),
  ]);
  res.status(204).send();
}));
router.delete('/blocks/:id', asyncRoute(async (req: Request, res: Response) => {
  await prisma.userBlock.deleteMany({ where: { userId: req.user!.userId, blockedUserId: req.params.id } });
  res.status(204).send();
}));
router.post('/reports', rateLimit({ windowMs: 3600000, limit: 20 }), asyncRoute(async (req: Request, res: Response): Promise<void> => {
  const input = z.object({ targetType: z.enum(['user', 'share', 'comment']), targetId: z.string().uuid(), reason: z.string().trim().min(5).max(2000) }).safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: 'Choose a target and explain the report (5–2000 characters).' }); return; }
  const { targetType, targetId, reason } = input.data;
  const target = targetType === 'user' ? await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } }) :
    targetType === 'share' ? await prisma.share.findUnique({ where: { id: targetId }, select: { userId: true } }) :
      await prisma.comment.findUnique({ where: { id: targetId }, select: { userId: true } });
  if (!target) { res.status(404).json({ error: 'Content no longer exists' }); return; }
  const targetUserId = 'userId' in target ? target.userId : target.id;
  const report = await prisma.contentReport.create({ data: { reporterId: req.user!.userId, targetType, targetId, targetUserId, reason } });
  res.status(201).json({ id: report.id, status: report.status });
}));
router.get('/reports', moderator, asyncRoute(async (req: Request, res: Response) => {
  const status = req.query.status === 'resolved' ? 'resolved' : 'open';
  const reports = await prisma.contentReport.findMany({ where: { status }, orderBy: { createdAt: 'desc' }, take: 100 });
  const userIds = Array.from(new Set(reports.map(r => r.targetUserId)));
  const commentIds = Array.from(new Set(reports.filter(r => r.targetType === 'comment').map(r => r.targetId)));
  const shareIds = Array.from(new Set(reports.filter(r => r.targetType === 'share').map(r => r.targetId)));

  const [users, comments, shares] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, suspended: true } }) : [],
    commentIds.length ? prisma.comment.findMany({ where: { id: { in: commentIds } }, select: { id: true, content: true, quote: true, articleId: true } }) : [],
    shareIds.length ? prisma.share.findMany({ where: { id: { in: shareIds } }, select: { id: true, note: true, articleId: true } }) : [],
  ]);

  const userMap = new Map(users.map(u => [u.id, u]));
  const commentMap = new Map(comments.map(c => [c.id, { content: c.content, quote: c.quote, articleId: c.articleId }]));
  const shareMap = new Map(shares.map(s => [s.id, { note: s.note, articleId: s.articleId }]));

  const enriched = reports.map(report => ({
    ...report,
    targetUser: userMap.get(report.targetUserId) ?? null,
    content: report.targetType === 'comment' ? (commentMap.get(report.targetId) ?? null)
      : report.targetType === 'share' ? (shareMap.get(report.targetId) ?? null)
      : null,
  }));
  res.json({ reports: enriched });
}));
router.patch('/reports/:id', moderator, asyncRoute(async (req: Request, res: Response): Promise<void> => {
  const input = z.object({ action: z.enum(['dismiss', 'remove-content', 'suspend-user']), note: z.string().trim().min(3).max(2000) }).safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: 'Choose an action and provide a moderation note.' }); return; }
  const report = await prisma.contentReport.findUnique({ where: { id: req.params.id } });
  if (!report || report.status !== 'open') { res.status(409).json({ error: 'Report is unavailable or already resolved' }); return; }
  const { action, note } = input.data;
  const target = await prisma.user.findUnique({ where: { id: report.targetUserId } });
  if (action !== 'dismiss' && (report.targetUserId === req.user!.userId || target?.isAdmin || target?.role === 'moderator' && !req.user!.isAdmin)) {
    res.status(403).json({ error: 'A moderator cannot take this action against that account.' }); return;
  }
  if (action === 'remove-content' && report.targetType === 'user') { res.status(400).json({ error: 'Choose a content report to remove content.' }); return; }
  await prisma.$transaction(async tx => {
    const claimed = await tx.contentReport.updateMany({ where: { id: report.id, status: 'open' }, data: { status: 'resolved', action, note, resolvedBy: req.user!.userId, resolvedAt: new Date() } });
    if (claimed.count !== 1) throw new Error('Report already resolved');
    if (action === 'remove-content') {
      if (report.targetType === 'comment') await tx.comment.deleteMany({ where: { id: report.targetId } });
      else await tx.share.deleteMany({ where: { id: report.targetId } });
    }
    if (action === 'suspend-user' && target) {
      await tx.user.update({ where: { id: target.id }, data: { suspended: true, tokenVersion: { increment: 1 }, sessions: { deleteMany: {} } } });
    }
  });
  if (action === 'suspend-user') io.in(`user:${report.targetUserId}`).disconnectSockets();
  res.status(204).send();
}));
router.post('/users/:id/restore', moderator, asyncRoute(async (req: Request, res: Response): Promise<void> => {
  if (!req.user!.isAdmin) { res.status(403).json({ error: 'Administrator access required' }); return; }
  await prisma.user.update({ where: { id: req.params.id }, data: { suspended: false } });
  res.status(204).send();
}));

export default router;
