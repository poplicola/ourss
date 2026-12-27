import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database';

const router = Router();

/**
 * GET /api/admin/integrations
 * Get status and configuration of all integrations
 */
router.get('/integrations', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getIntegrationStatus } = await import('../../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status);
  } catch (error) {
    console.error('Get integrations error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PUT /api/admin/integrations/llm  (alias: /integrations/claude for the current admin UI)
 * Configure digests: schedule, on/off, and the community's own OpenAI key.
 * A key set in the environment (OPENAI_API_KEY) takes precedence over a saved one.
 * Models come from env (LLM_DIGEST_MODEL, LLM_RECAP_MODEL).
 */
async function updateLlmIntegration(req: Request, res: Response): Promise<void> {
  try {
    const { digestEnabled, digestSchedule, apiKey } = req.body;
    const { setSetting, deleteSetting, SETTINGS } = await import('../../services/settingsService');

    if (apiKey !== undefined) {
      if (apiKey === '' || apiKey === null) {
        await deleteSetting(SETTINGS.OPENAI_API_KEY);
      } else if (typeof apiKey === 'string' && apiKey.trim().length >= 20 && apiKey.length <= 400) {
        await setSetting(SETTINGS.OPENAI_API_KEY, apiKey.trim());
      } else {
        res.status(400).json({ error: 'That does not look like an OpenAI API key.' });
        return;
      }
    }

    if (digestEnabled !== undefined) {
      await setSetting(SETTINGS.DIGEST_ENABLED, digestEnabled ? 'true' : 'false');
    }

    if (digestSchedule !== undefined) {
      await setSetting(SETTINGS.DIGEST_SCHEDULE, digestSchedule);
    }

    const { getIntegrationStatus } = await import('../../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.llm);
  } catch (error) {
    console.error('Update LLM integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
router.put('/integrations/llm', updateLlmIntegration);
router.put('/integrations/claude', updateLlmIntegration);
router.put('/integrations/openai', updateLlmIntegration); // the path the admin screen uses

/**
 * GET /api/admin/integrations/llm  (alias: /integrations/claude)
 */
async function getLlmIntegration(_req: Request, res: Response): Promise<void> {
  try {
    const { getIntegrationStatus } = await import('../../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.llm);
  } catch (error) {
    console.error('Get LLM integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
}
router.get('/integrations/llm', getLlmIntegration);
router.get('/integrations/claude', getLlmIntegration);

/**
 * PUT /api/admin/integrations/email
 * Configure email integration (Resend)
 */
router.put('/integrations/email', async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      apiKey,
      fromEmail,
      fromName,
      tableDigestEnabled,
      tableDigestSchedule,
      onboardingEnabled,
      activityNotificationsEnabled,
    } = req.body;
    const { setSetting, deleteSetting, getSetting, SETTINGS } = await import('../../services/settingsService');

    if (apiKey !== undefined) {
      if (apiKey === '' || apiKey === null) {
        await deleteSetting(SETTINGS.RESEND_API_KEY);
      } else {
        await setSetting(SETTINGS.RESEND_API_KEY, String(apiKey).trim());
      }
    }

    if (fromEmail !== undefined) {
      await setSetting(SETTINGS.DEFAULT_FROM_EMAIL, String(fromEmail).trim());
    }

    if (fromName !== undefined) {
      await setSetting(SETTINGS.DEFAULT_FROM_NAME, String(fromName).trim());
    }

    let scheduleChanged = false;
    if (tableDigestEnabled !== undefined) {
      await setSetting(SETTINGS.EMAIL_TABLE_DIGEST_ENABLED, tableDigestEnabled ? 'true' : 'false');
    }

    if (tableDigestSchedule !== undefined && typeof tableDigestSchedule === 'string' && tableDigestSchedule.trim()) {
      await setSetting(SETTINGS.EMAIL_TABLE_DIGEST_SCHEDULE, tableDigestSchedule.trim());
      scheduleChanged = true;
    }

    if (onboardingEnabled !== undefined) {
      await setSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED, onboardingEnabled ? 'true' : 'false');
      if (onboardingEnabled && !(await getSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED_AT))) {
        // Guard existing members: only accounts created after onboarding is enabled enter the sequence.
        await setSetting(SETTINGS.EMAIL_ONBOARDING_ENABLED_AT, new Date().toISOString());
      }
    }

    if (activityNotificationsEnabled !== undefined) {
      await setSetting(
        SETTINGS.EMAIL_ACTIVITY_NOTIFICATIONS_ENABLED,
        activityNotificationsEnabled ? 'true' : 'false'
      );
    }

    if (scheduleChanged) {
      const { startTableDigestScheduler } = await import('../../services/tableDigestEmailService');
      await startTableDigestScheduler();
    }

    const { getIntegrationStatus } = await import('../../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.email);
  } catch (error) {
    console.error('Update email integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * PUT /api/admin/integrations/deep-links
 * Optional mobile Universal Links / Android App Links association configuration.
 */
router.put('/integrations/deep-links', async (req: Request, res: Response): Promise<void> => {
  try {
    const { iosTeamId, iosBundleId, iosAppStoreId, iosTestflightUrl, androidPackage, androidFingerprints } = req.body;
    const { setSetting, deleteSetting, getDeepLinkConfig, sanitizeTestflightUrl, SETTINGS } = await import('../../services/settingsService');

    const saveOrDelete = async (key: string, val: unknown) => {
      if (val === undefined) return;
      const str = typeof val === 'string' ? val.trim() : '';
      if (!str) await deleteSetting(key);
      else await setSetting(key, str);
    };

    if (iosTestflightUrl !== undefined) {
      const rawTf = typeof iosTestflightUrl === 'string' ? iosTestflightUrl.trim() : '';
      if (!rawTf) {
        await deleteSetting(SETTINGS.TESTFLIGHT_PUBLIC_URL);
      } else {
        const cleanTf = sanitizeTestflightUrl(rawTf);
        if (!cleanTf) {
          res.status(400).json({ error: 'TestFlight link must be an https://testflight.apple.com/... URL.' });
          return;
        }
        await setSetting(SETTINGS.TESTFLIGHT_PUBLIC_URL, cleanTf);
      }
    }

    await saveOrDelete(SETTINGS.IOS_APP_TEAM_ID, iosTeamId);
    await saveOrDelete(SETTINGS.IOS_APP_BUNDLE_ID, iosBundleId);
    await saveOrDelete(SETTINGS.IOS_APP_STORE_ID, iosAppStoreId);
    await saveOrDelete(SETTINGS.ANDROID_APP_PACKAGE, androidPackage);
    if (androidFingerprints !== undefined) {
      const joined = Array.isArray(androidFingerprints)
        ? androidFingerprints.join(',')
        : String(androidFingerprints || '').trim();
      await saveOrDelete(SETTINGS.ANDROID_SHA256_FINGERPRINTS, joined);
    }

    res.json(await getDeepLinkConfig());
  } catch (error) {
    console.error('Update deep links integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/admin/starter-feeds & PUT /api/admin/starter-feeds
 * Standalone host-curated starter feed shelf for WelcomeTour (no external services required).
 */
router.get('/starter-feeds', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { getHostStarterFeeds } = await import('../../services/settingsService');
    res.json({ feeds: await getHostStarterFeeds() });
  } catch (error) {
    console.error('Get host starter feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/starter-feeds', async (req: Request, res: Response): Promise<void> => {
  try {
    const schema = z.object({
      feeds: z
        .array(
          z.object({
            url: z.string().trim().url().max(2048),
            title: z.string().trim().min(1).max(120),
            note: z.string().trim().max(180).optional(),
          })
        )
        .max(12),
    });
    const { feeds } = schema.parse(req.body);
    const { setHostStarterFeeds } = await import('../../services/settingsService');
    const saved = await setHostStarterFeeds(feeds);
    res.json({ feeds: saved });
  } catch (error) {
    if (error instanceof z.ZodError) {
      res.status(400).json({ error: 'Check the feed URLs and titles.', details: error.issues });
      return;
    }
    console.error('Update host starter feeds error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/email/table-digest/trigger
 * Manually send the Sunday "On the Table" email now (only when Resend + toggle are configured).
 */
router.post('/email/table-digest/trigger', async (_req: Request, res: Response): Promise<void> => {
  try {
    const { sendTableDigestToAllMembers } = await import('../../services/tableDigestEmailService');
    const result = await sendTableDigestToAllMembers();
    res.json({ success: true, ...result });
  } catch (error) {
    console.error('Trigger table digest email error:', error);
    res.status(500).json({ error: 'Failed to send Table digest emails' });
  }
});

/**
 * PUT /api/admin/integrations/analytics
 * Configure analytics integration (Umami)
 */
router.put('/integrations/analytics', async (req: Request, res: Response): Promise<void> => {
  try {
    const { enabled, websiteId, scriptUrl } = req.body;
    const { setSetting, SETTINGS } = await import('../../services/settingsService');

    if (enabled !== undefined) {
      await setSetting(SETTINGS.UMAMI_ENABLED, enabled ? 'true' : 'false');
    }

    if (websiteId !== undefined) {
      await setSetting(SETTINGS.UMAMI_WEBSITE_ID, websiteId);
    }

    if (scriptUrl !== undefined) {
      await setSetting(SETTINGS.UMAMI_SCRIPT_URL, scriptUrl);
    }

    const { getIntegrationStatus } = await import('../../services/settingsService');
    const status = await getIntegrationStatus();
    res.json(status.analytics);
  } catch (error) {
    console.error('Update analytics integration error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * POST /api/admin/integrations/llm/test  (alias: /integrations/claude/test)
 * Makes one tiny OpenAI call to prove the key and model work.
 */
async function testLlmIntegration(_req: Request, res: Response): Promise<void> {
  try {
    const { checkLlmAvailable, isLlmConfigured } = await import('../../services/llmService');
    if (!await isLlmConfigured()) {
      res.status(400).json({ error: 'No OpenAI key is set. Add one above, then test again.' });
      return;
    }
    const ok = await checkLlmAvailable();
    if (ok) {
      res.json({ success: true, message: 'OpenAI is reachable and the key works' });
    } else {
      res.status(400).json({ error: 'OpenAI call failed. Check the key and LLM_RECAP_MODEL.' });
    }
  } catch (error) {
    console.error('Test LLM error:', error);
    res.status(500).json({ error: 'Failed to test LLM' });
  }
}
router.post('/integrations/llm/test', testLlmIntegration);
router.post('/integrations/claude/test', testLlmIntegration);
router.post('/integrations/openai/test', testLlmIntegration);

/**
 * POST /api/admin/integrations/email/test
 * Test email configuration by sending a test email
 */
router.post('/integrations/email/test', async (req: Request, res: Response): Promise<void> => {
  try {
    const { to, template } = req.body;

    if (!to) {
      res.status(400).json({ error: 'Email address is required' });
      return;
    }

    let success = false;
    if (template === 'table') {
      const { assembleTableDigestForUser, renderTableDigestEmail } = await import('../../services/tableDigestEmailService');
      const { sendEmail } = await import('../../services/emailService');
      const data = await assembleTableDigestForUser(req.user!.userId);
      if (data) {
        const rendered = renderTableDigestEmail(data);
        success = await sendEmail({ to, subject: `[Preview] ${rendered.subject}`, html: rendered.html, text: rendered.text });
      }
    } else if (template === 'welcome') {
      const { renderWelcomeEmailHtml } = await import('../../services/lifecycleEmailService');
      const { getInstanceBranding, sendEmail } = await import('../../services/emailService');
      const { instanceName, baseUrl } = await getInstanceBranding();
      const shares = await prisma.share.findMany({
        where: { user: { suspended: false } },
        orderBy: { createdAt: 'desc' },
        take: 3,
        include: {
          user: { select: { username: true, displayName: true } },
          article: { select: { id: true, title: true, feed: { select: { title: true } } } },
        },
      });
      const rendered = renderWelcomeEmailHtml({
        instanceName,
        baseUrl,
        recipientName: req.user!.username,
        recentShares: shares.map((s) => ({
          articleId: s.article.id,
          title: s.article.title,
          feedTitle: s.article.feed.title,
          sharerName: s.user.displayName || s.user.username,
          note: s.note,
        })),
      });
      success = await sendEmail({ to, subject: `[Preview] ${rendered.subject}`, html: rendered.html, text: rendered.text });
    } else if (template === 'mention') {
      const { renderActivityPullEmailHtml } = await import('../../services/lifecycleEmailService');
      const { getInstanceBranding, sendEmail } = await import('../../services/emailService');
      const { instanceName, baseUrl } = await getInstanceBranding();
      const rendered = renderActivityPullEmailHtml({
        instanceName,
        baseUrl,
        recipientName: req.user!.username,
        items: [
          {
            kind: 'mention',
            actorName: 'Sam',
            articleId: 'preview',
            articleTitle: 'What makes a calm reading room actually stick',
            commentId: 'preview-comment',
            excerpt: `@${req.user!.username} this middle section reminded me of our conversation last week — curious what you think.`,
          },
        ],
      });
      success = await sendEmail({ to, subject: `[Preview] ${rendered.subject}`, html: rendered.html, text: rendered.text });
    } else {
      const { sendTestEmail } = await import('../../services/emailService');
      success = await sendTestEmail(to);
    }

    if (success) {
      res.json({ success: true, message: `Email sent to ${to}` });
    } else {
      res.status(500).json({ error: 'Failed to send test email. Check your Resend API key and verified sender.' });
    }
  } catch (error) {
    console.error('Test email error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
