import { Request, Response, NextFunction } from 'express';
import { verifyToken, JWTPayload } from '../utils/auth';
import { prisma } from '../config/database';

declare global {
  namespace Express {
    interface Request { user?: JWTPayload; }
  }
}

// Database checks make account deletion, password changes and session revocation
// effective immediately, even while a previously issued JWT has not expired.
export async function verifyAuthenticatedUser(token: string): Promise<JWTPayload> {
  const payload = verifyToken(token);
  const user = await prisma.user.findUnique({ where: { id: payload.userId } });
  if (!user || user.suspended || (payload.tokenVersion ?? 0) !== user.tokenVersion) throw new Error('Account unavailable');
  if (payload.sessionId) {
    const session = await prisma.deviceSession.findFirst({ where: {
      id: payload.sessionId, userId: user.id, revokedAt: null, expiresAt: { gt: new Date() },
    } });
    if (!session) throw new Error('Session unavailable');
    payload.sessionExpiresAt = session.expiresAt.getTime();
  }
  return { ...payload, username: user.username, isAdmin: user.isAdmin, role: user.role };
}

export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new Error('No token');
    req.user = await verifyAuthenticatedUser(header.substring(7));
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
}

export async function optionalAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) req.user = await verifyAuthenticatedUser(header.substring(7));
  } catch { /* Anonymous view must not inherit invalid identity. */ }
  next();
}
