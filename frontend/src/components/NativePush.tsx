import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { communityFetch } from '../lib/community';
import { useAuthStore } from '../store/useStore';

const ID = /^[A-Za-z0-9_-]{1,128}$/;

// iPhone and iPad only for now. The Android app has no Firebase project behind it,
// and asking Android to register without one crashes the app.
const pushAvailable = () => Capacitor.getPlatform() === 'ios';

/** Tell the community server to stop sending pushes to this phone. Call before signing out. */
export async function unregisterPush(token: string | null): Promise<void> {
  if (!pushAvailable() || !token) return;
  try {
    await communityFetch('/api/push/unregister', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  } catch { /* Offline: the address stays until this phone signs in again (as anyone) or Apple reports the app removed. */ }
}

/**
 * In the iOS app, asks for notification permission once a member is signed in,
 * hands the phone's push address to their community server, and opens the
 * article when a notification is tapped. Renders nothing.
 */
export default function NativePush() {
  const navigate = useNavigate();
  const token = useAuthStore((state) => state.token);

  useEffect(() => {
    if (!pushAvailable() || !token) return;
    let disposed = false;
    const handles: { remove: () => Promise<void> }[] = [];
    const keep = (handle: { remove: () => Promise<void> }) => {
      if (disposed) void handle.remove(); else handles.push(handle);
    };

    async function start() {
      keep(await PushNotifications.addListener('registration', (device) => {
        void communityFetch('/api/push/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ token: device.value }),
        }).catch(() => undefined);
      }));
      keep(await PushNotifications.addListener('registrationError', (error) => {
        console.debug('Push registration failed:', error.error);
      }));
      keep(await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        // The payload came over the network: only ever build a reading route from it.
        const data = action.notification.data ?? {};
        if (typeof data.articleId !== 'string' || !ID.test(data.articleId)) return;
        const comment = typeof data.commentId === 'string' && ID.test(data.commentId) ? `?comment=${data.commentId}` : '';
        navigate(`/article/${data.articleId}${comment}`);
      }));

      let permission = await PushNotifications.checkPermissions();
      if (permission.receive === 'prompt' || permission.receive === 'prompt-with-rationale') {
        permission = await PushNotifications.requestPermissions();
      }
      if (permission.receive === 'granted' && !disposed) await PushNotifications.register();
    }

    start().catch((error) => console.debug('Push setup failed:', error));
    return () => { disposed = true; handles.forEach((handle) => void handle.remove()); };
  }, [token, navigate]);

  return null;
}
