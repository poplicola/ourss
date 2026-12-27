import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { requireAdmin } from '../middleware/admin';
import statsUsersFeedsRouter from './admin/statsUsersFeeds';
import analyticsEmailDigestsRouter from './admin/analyticsEmailDigests';
import integrationsRouter from './admin/integrations';
import announcementsMaintenanceRouter from './admin/announcementsMaintenance';

const router = Router();

// All admin routes require authentication and admin privileges
router.use(authenticate, requireAdmin);

router.use(statsUsersFeedsRouter);
router.use(analyticsEmailDigestsRouter);
router.use(integrationsRouter);
router.use(announcementsMaintenanceRouter);

export default router;
