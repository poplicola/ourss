import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database';

export async function requireAdmin(req: Request, res: Response, next: NextFunction): Promise<any> {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    // Check if user is admin
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: { isAdmin: true, role: true }
    });

    if (!user || !user.isAdmin) {
      return res.status(403).json({ error: 'Admin access required' });
    }

    // Optionally attach admin info to request
    req.user.isAdmin = true;
    req.user.role = user.role;

    next();
  } catch (error) {
    console.error('Admin middleware error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
