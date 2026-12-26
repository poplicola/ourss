import rateLimit from 'express-rate-limit';
import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth';
import { generateEpub } from '../services/epubExportService';

const router = Router();

// All routes require authentication
router.use(authenticate);

const exportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
});

const exportSchema = z.object({
  includeLiked: z.boolean().optional(),
  includeDigest: z.boolean().optional(),
  includeShared: z.boolean().optional(),
  digestId: z.string().optional(),
  articleIds: z.array(z.string()).max(50).optional(),
  days: z.number().min(1).max(365).optional().default(7), // Default to last 7 days
});

/**
 * POST /api/export/epub
 * Generate EPUB export of selected articles
 */
router.post('/epub', exportLimiter, async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const validatedData = exportSchema.parse(req.body);

    // Validate that at least one source is selected
    if (!validatedData.includeLiked && !validatedData.includeDigest && !validatedData.includeShared && (!validatedData.articleIds || validatedData.articleIds.length === 0)) {
      res.status(400).json({ error: 'Please select at least one content source' });
      return;
    }

    // Validate digest ID if includeDigest is true
    if (validatedData.includeDigest && !validatedData.digestId) {
      res.status(400).json({ error: 'Digest ID is required when including digest articles' });
      return;
    }

    console.log(`Generating EPUB export for user ${userId}`);

    // Generate EPUB
    const epubBuffer = await generateEpub(userId, {
      includeLiked: validatedData.includeLiked,
      includeDigest: validatedData.includeDigest,
      includeShared: validatedData.includeShared,
      digestId: validatedData.digestId,
      articleIds: validatedData.articleIds,
      days: validatedData.days,
    });

    // Set headers for EPUB download
    const filename = `My_Reading_Digest_${new Date().toISOString().split('T')[0]}.epub`;

    res.setHeader('Content-Type', 'application/epub+zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', epubBuffer.length);

    res.send(epubBuffer);
  } catch (error) {
    console.error('EPUB export error:', error);

    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Invalid request data', details: error.issues });
      return;
    }

    if (error instanceof Error && error.message === 'No articles selected for export') {
      res.status(400).json({ error: error.message });
      return;
    }

    res.status(500).json({ error: 'Failed to generate EPUB export' });
  }
});

export default router;
