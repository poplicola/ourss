import crypto from 'crypto';
import { prisma } from '../config/database';
import { generateToken } from '../utils/auth';

export const refreshHash = (value: string): string => crypto.createHash('sha256').update(value).digest('hex');

export async function createSession(userId: string, label: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  const refreshToken = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 86400000);
  const session = await prisma.deviceSession.create({ data: {
    userId, label: label.slice(0, 120), refreshHash: refreshHash(refreshToken), expiresAt,
  } });
  return {
    token: generateToken({ userId, username: user.username, sessionId: session.id, tokenVersion: user.tokenVersion }),
    refreshToken, sessionId: session.id, sessionExpiresAt: expiresAt.toISOString(),
  };
}

export async function renewSession(value: string) {
  const hash = refreshHash(value);
  const session = await prisma.deviceSession.findUnique({ where: { refreshHash: hash }, include: { user: true } });
  if (!session || session.user.suspended || session.revokedAt || session.expiresAt <= new Date()) return null;
  const refreshToken = crypto.randomBytes(32).toString('hex');
  // Compare-and-swap permits only one successful use of a refresh token.
  const changed = await prisma.deviceSession.updateMany({
    where: { id: session.id, refreshHash: hash, revokedAt: null, expiresAt: { gt: new Date() } },
    data: { refreshHash: refreshHash(refreshToken) },
  });
  if (changed.count !== 1) return null;
  return {
    token: generateToken({ userId: session.userId, username: session.user.username,
      tokenVersion: session.user.tokenVersion, sessionId: session.id }),
    refreshToken, sessionId: session.id, sessionExpiresAt: session.expiresAt.toISOString(),
  };
}
