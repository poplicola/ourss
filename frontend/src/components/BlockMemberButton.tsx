import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { communityFetch } from '../lib/community';
import { useAuthStore, useNotificationsStore } from '../store/useStore';
import toast from 'react-hot-toast';

export default function BlockMemberButton({ userId, username }: { userId: string; username: string }) {
  const token = useAuthStore(state => state.token);
  const currentUserId = useAuthStore(state => state.user?.id);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  if (!token || currentUserId === userId) return null;
  async function block() {
    if (!window.confirm(`Block @${username}? Their community shares, comments and notifications will be hidden. You can unblock them in Settings.`)) return;
    setBusy(true);
    try {
      const response = await communityFetch(`/api/moderation/blocks/${encodeURIComponent(userId)}`, { method: 'PUT', headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not block this member.');
      const previous = useNotificationsStore.getState();
      const notifications = previous.notifications.filter(item => item.fromUser.id !== userId);
      const removedUnread = previous.notifications.filter(item => item.fromUser.id === userId && !item.read).length;
      useNotificationsStore.setState({ notifications, unreadCount: Math.max(0, previous.unreadCount - removedUnread) });
      toast.success('Member blocked'); navigate('/friends');
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not block this member.'); }
    finally { setBusy(false); }
  }
  return <button className="btn" disabled={busy} onClick={() => void block()}>Block member</button>;
}
