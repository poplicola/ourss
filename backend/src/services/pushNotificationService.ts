import apn from '@parse/node-apn';
import { prisma } from '../config/database';

/**
 * APNs Push Notification Service
 *
 * Configuration needed in .env:
 * APNS_KEY_PATH=/path/to/AuthKey_XXXXXXXXXX.p8 (or APNS_KEY_BASE64=<the .p8 file, base64-encoded>)
 * APNS_KEY_ID=XXXXXXXXXX (10-character key ID from Apple)
 * APNS_TEAM_ID=XXXXXXXXXX (10-character Team ID from Apple)
 * APNS_BUNDLE_ID=co.fourfold.ourss (your app's bundle ID)
 * APNS_PRODUCTION=false (set to true for production)
 */

interface PushNotificationPayload {
  title: string;
  body: string;
  badge?: number;
  sound?: string;
  data?: Record<string, any>;
}

class PushNotificationService {
  private provider: apn.Provider | null = null;

  constructor() {
    this.initializeProvider();
  }

  private initializeProvider() {
    // The key is either the .p8 file's contents, base64-encoded (easier to hand
    // to a container than a mounted file), or a path to that file.
    const encoded = process.env.APNS_KEY_BASE64;
    const key = encoded ? Buffer.from(encoded, 'base64').toString('utf8') : process.env.APNS_KEY_PATH;
    const keyId = process.env.APNS_KEY_ID;
    const teamId = process.env.APNS_TEAM_ID;
    const production = process.env.APNS_PRODUCTION === 'true';

    if (!key || !keyId || !teamId) {
      console.warn('⚠️  APNs credentials not configured. Push notifications will not be sent.');
      console.warn('   Set APNS_KEY_PATH (or APNS_KEY_BASE64), APNS_KEY_ID, and APNS_TEAM_ID in .env');
      return;
    }
    if (encoded && !key.includes('-----BEGIN PRIVATE KEY-----')) {
      console.error('❌ APNS_KEY_BASE64 does not decode to a .p8 private key. Push notifications will not be sent.');
      return;
    }

    try {
      this.provider = new apn.Provider({
        token: {
          key,
          keyId: keyId,
          teamId: teamId,
        },
        production: production,
      });

      console.log(`✅ APNs Provider initialized (${production ? 'production' : 'development'} mode)`);
    } catch (error) {
      console.error('❌ Failed to initialize APNs Provider:', error);
    }
  }

  /**
   * Send push notification to a specific user
   */
  async sendToUser(userId: string, payload: PushNotificationPayload): Promise<boolean> {
    if (!this.provider) {
      console.log('⚠️  APNs not configured, skipping push notification');
      return false;
    }

    try {
      // Get user's push token
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { pushToken: true, username: true },
      });

      if (!user?.pushToken) {
        console.log(`⚠️  User ${userId} has no push token registered`);
        return false;
      }

      return await this.sendToToken(user.pushToken, payload, user.username);
    } catch (error) {
      console.error('❌ Error sending push notification:', error);
      return false;
    }
  }

  /**
   * Send push notification directly to a device token
   */
  async sendToToken(deviceToken: string, payload: PushNotificationPayload, username?: string): Promise<boolean> {
    if (!this.provider) {
      return false;
    }

    try {
      const notification = new apn.Notification();

      // Configure notification
      notification.alert = {
        title: payload.title,
        body: payload.body,
      };

      if (payload.badge !== undefined) {
        notification.badge = payload.badge;
      }
      notification.sound = payload.sound || 'default';
      notification.topic = process.env.APNS_BUNDLE_ID || 'co.fourfold.ourss';

      // Add custom data
      if (payload.data) {
        notification.payload = payload.data;
      }

      // Send notification
      const result = await this.provider.send(notification, deviceToken);

      if (result.failed.length > 0) {
        console.error(`❌ Failed to send push to ${username || deviceToken.substring(0, 20)}:`, result.failed[0].response);

        // If token is invalid, remove it from database
        if (result.failed[0].status === 410) {
          console.log(`🗑️  Removing invalid token for ${username}`);
          await this.removeInvalidToken(deviceToken);
        }

        return false;
      }

      console.log(`✅ Push notification sent to ${username || deviceToken.substring(0, 20)}`);
      return true;
    } catch (error) {
      console.error('❌ Error sending push notification:', error);
      return false;
    }
  }

  /**
   * Remove invalid device token from database
   */
  private async removeInvalidToken(deviceToken: string): Promise<void> {
    try {
      await prisma.user.updateMany({
        where: { pushToken: deviceToken },
        data: { pushToken: null },
      });
    } catch (error) {
      console.error('Error removing invalid token:', error);
    }
  }

  /**
   * Send notification about a new comment
   */
  async sendCommentNotification(
    recipientUserId: string,
    commenterUsername: string,
    articleTitle: string,
    articleId: string,
    commentId: string
  ): Promise<boolean> {
    return this.sendToUser(recipientUserId, {
      title: `New comment from @${commenterUsername}`,
      body: `On: ${articleTitle}`,
      sound: 'default',
      data: {
        type: 'comment',
        articleId,
        commentId,
        fromUsername: commenterUsername,
      },
    });
  }

  /**
   * Send notification about being mentioned in a comment
   */
  async sendMentionNotification(
    recipientUserId: string,
    mentionerUsername: string,
    articleTitle: string,
    articleId: string,
    commentId: string
  ): Promise<boolean> {
    return this.sendToUser(recipientUserId, {
      title: `@${mentionerUsername} mentioned you`,
      body: `In: ${articleTitle}`,
      sound: 'default',
      data: {
        type: 'mention',
        articleId,
        commentId,
        fromUsername: mentionerUsername,
      },
    });
  }

  /**
   * Send notification about a reply to the recipient's comment, or (inThread)
   * a reply to someone else inside a thread the recipient started
   */
  async sendReplyNotification(
    recipientUserId: string,
    replierUsername: string,
    articleTitle: string,
    articleId: string,
    commentId: string,
    inThread = false
  ): Promise<boolean> {
    return this.sendToUser(recipientUserId, {
      title: inThread ? `@${replierUsername} replied in your thread` : `@${replierUsername} replied to your comment`,
      body: `On: ${articleTitle}`,
      sound: 'default',
      data: { type: 'reply', articleId, commentId, fromUsername: replierUsername },
    });
  }

  /**
   * Send notification about a comment on an article the recipient has read
   */
  async sendReadCommentNotification(
    recipientUserId: string,
    commenterUsername: string,
    articleTitle: string,
    articleId: string,
    commentId: string
  ): Promise<boolean> {
    return this.sendToUser(recipientUserId, {
      title: `@${commenterUsername} commented on something you read`,
      body: articleTitle,
      sound: 'default',
      data: { type: 'comment', articleId, commentId, fromUsername: commenterUsername },
    });
  }

  /**
   * Send notification about an article being shared
   */
  async sendShareNotification(
    recipientUserId: string,
    sharerUsername: string,
    articleTitle: string,
    articleId: string,
    shareNote?: string
  ): Promise<boolean> {
    return this.sendToUser(recipientUserId, {
      title: `@${sharerUsername} shared an article`,
      body: shareNote || articleTitle,
      sound: 'default',
      data: {
        type: 'share',
        articleId,
        fromUsername: sharerUsername,
      },
    });
  }

  /**
   * Send notification about a new digest
   */
  async sendDigestNotification(
    recipientUserId: string,
    digestType: string,
    digestId: string
  ): Promise<boolean> {
    return this.sendToUser(recipientUserId, {
      title: 'Your weekly digest is ready',
      body: `Check out your ${digestType} digest`,
      sound: 'default',
      data: {
        type: 'digest',
        digestId,
        digestType,
      },
    });
  }

  /**
   * Shutdown the APNs provider
   */
  async shutdown(): Promise<void> {
    if (this.provider) {
      this.provider.shutdown();
      console.log('📱 APNs Provider shut down');
    }
  }
}

// Export singleton instance
export const pushNotificationService = new PushNotificationService();
