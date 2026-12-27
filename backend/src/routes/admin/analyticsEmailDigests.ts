import { Router, Request, Response } from 'express';
import { prisma } from '../../config/database';

const router = Router();

/**
 * GET /api/admin/analytics/insights
 * Get comprehensive analytics insights (aggregate data only)
 * For Claude Code and admin dashboard
 */
router.get('/analytics/insights', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getAnalyticsInsights } = await import('../../services/analyticsService');
    const insights = await getAnalyticsInsights();
    res.json(insights);
  } catch (error) {
    console.error('Get analytics insights error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/analytics/narrative
 * Get AI-generated narrative from analytics data
 * For quick summaries and insights
 */
router.get('/analytics/narrative', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getAnalyticsInsights, generateInsightsNarrative } = await import('../../services/analyticsService');
    const insights = await getAnalyticsInsights();
    const narrative = await generateInsightsNarrative(insights);
    res.json({ narrative, insights });
  } catch (error) {
    console.error('Get analytics narrative error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/analytics/status
 * Check Umami analytics configuration status (DB settings + env fallback)
 */
router.get('/analytics/status', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { env } = await import('../../config/env');
    const { getSetting, isUmamiConfigured, SETTINGS } = await import('../../services/settingsService');
    const [dbConfigured, websiteId, scriptUrl] = await Promise.all([
      isUmamiConfigured(),
      getSetting(SETTINGS.UMAMI_WEBSITE_ID),
      getSetting(SETTINGS.UMAMI_SCRIPT_URL),
    ]);
    const configured = dbConfigured || Boolean(env.UMAMI_API_URL && websiteId);

    res.json({
      configured,
      umamiUrl: configured ? (env.UMAMI_API_URL || null) : null,
      websiteId: configured ? websiteId : null,
      scriptUrl: configured ? scriptUrl : null,
    });
  } catch (error) {
    console.error('Get analytics status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/email/status
 * Check email service configuration status (DB settings + env fallback)
 */
router.get('/email/status', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getSetting, isEmailConfigured, SETTINGS } = await import('../../services/settingsService');
    const [configured, fromEmail, fromName] = await Promise.all([
      isEmailConfigured(),
      getSetting(SETTINGS.DEFAULT_FROM_EMAIL),
      getSetting(SETTINGS.DEFAULT_FROM_NAME),
    ]);

    res.json({
      configured,
      fromEmail: configured ? fromEmail : null,
      fromName: configured ? fromName : null,
      provider: configured ? 'resend' : null,
    });
  } catch (error) {
    console.error('Get email status error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/email/test
 * Send a test email to verify email service is working
 */
router.post('/email/test', async (req: Request, res: Response): Promise<void> => {
  try {
    const { to } = req.body;

    if (!to) {
      res.status(400).json({ error: 'Email address is required' });
      return;
    }

    const { sendTestEmail } = await import('../../services/emailService');
    const success = await sendTestEmail(to);

    if (success) {
      res.json({ success: true, message: `Test email sent to ${to}` });
    } else {
      res.status(500).json({ error: 'Failed to send test email' });
    }
  } catch (error) {
    console.error('Send test email error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/digests/trigger
 * Manually trigger weekly digest generation for all users
 */
router.post('/digests/trigger', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { generateWeeklyDigests } = await import('../../services/digestService');

    // Trigger digest generation asynchronously
    generateWeeklyDigests()
      .then(() => console.log('✓ Manual digest generation completed'))
      .catch((error) => console.error('✗ Manual digest generation failed:', error));

    res.json({
      success: true,
      message: 'Weekly digest generation started. Check server logs for progress.',
    });
  } catch (error) {
    console.error('Trigger digest error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/digests/:id/reformat
 * Regenerate digest content from structured data (useful after formatter updates)
 */
router.post('/digests/:id/reformat', async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;

    const digest = await prisma.digest.findUnique({
      where: { id },
    });

    if (!digest) {
      res.status(404).json({ error: 'Digest not found' });
      return;
    }

    if (!digest.structuredData) {
      res.status(400).json({ error: 'Digest has no structured data to reformat' });
      return;
    }

    const { formatDigestContent } = await import('../../services/digestFormatter');
    const structuredDigest = JSON.parse(digest.structuredData as string);
    const newContent = formatDigestContent(structuredDigest);

    await prisma.digest.update({
      where: { id },
      data: { content: newContent },
    });

    res.json({
      success: true,
      message: 'Digest content regenerated successfully',
    });
  } catch (error) {
    console.error('Reformat digest error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
