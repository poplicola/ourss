import { useState, useEffect } from 'react';
import { Trash2, Eye, EyeOff, Megaphone, Plus, Edit3, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { adminAnnouncements } from '../../lib/api';
import type { Announcement } from './types';

interface AnnouncementsTabProps {
  token: string;
}

export default function AnnouncementsTab({ token }: AnnouncementsTabProps) {
  const [announcementsList, setAnnouncementsList] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAnnouncementForm, setShowAnnouncementForm] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);
  const [announcementForm, setAnnouncementForm] = useState({
    title: '',
    content: '',
    type: 'modal' as 'modal' | 'notification',
    priority: 0,
    isActive: true,
    expiresAt: '',
    targetRole: '' as '' | 'user' | 'admin',
  });

  async function loadAnnouncements() {
    const data = await adminAnnouncements.getAll(token);
    setAnnouncementsList(data.announcements);
  }

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const data = await adminAnnouncements.getAll(token);
        if (active) {
          setAnnouncementsList(data.announcements);
        }
      } catch (error) {
        if (active) {
          console.error('Error loading data:', error);
          toast.error('Failed to load data');
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      active = false;
    };
  }, [token]);

  function resetAnnouncementForm() {
    setAnnouncementForm({
      title: '',
      content: '',
      type: 'modal',
      priority: 0,
      isActive: true,
      expiresAt: '',
      targetRole: '',
    });
    setEditingAnnouncement(null);
    setShowAnnouncementForm(false);
  }

  function startEditAnnouncement(announcement: Announcement) {
    setEditingAnnouncement(announcement);
    setAnnouncementForm({
      title: announcement.title,
      content: announcement.content,
      type: announcement.type,
      priority: announcement.priority,
      isActive: announcement.isActive,
      expiresAt: announcement.expiresAt ? announcement.expiresAt.split('T')[0] : '',
      targetRole: (announcement.targetRole as '' | 'user' | 'admin') || '',
    });
    setShowAnnouncementForm(true);
  }

  async function saveAnnouncement() {
    try {
      const data = {
        title: announcementForm.title,
        content: announcementForm.content,
        type: announcementForm.type,
        priority: announcementForm.priority,
        isActive: announcementForm.isActive,
        expiresAt: announcementForm.expiresAt ? new Date(announcementForm.expiresAt).toISOString() : null,
        targetRole: announcementForm.targetRole || null,
      };

      if (editingAnnouncement) {
        await adminAnnouncements.update(token, editingAnnouncement.id, data);
        toast.success('Announcement updated');
      } else {
        await adminAnnouncements.create(token, data);
        toast.success('Announcement created');
      }

      resetAnnouncementForm();
      await loadAnnouncements();
    } catch (error) {
      toast.error(editingAnnouncement ? 'Failed to update announcement' : 'Failed to create announcement');
    }
  }

  async function deleteAnnouncement(id: string) {
    if (!confirm('Are you sure you want to delete this announcement?')) return;

    try {
      await adminAnnouncements.delete(token, id);
      toast.success('Announcement deleted');
      await loadAnnouncements();
    } catch (error) {
      toast.error('Failed to delete announcement');
    }
  }

  async function toggleAnnouncementActive(announcement: Announcement) {
    try {
      await adminAnnouncements.update(token, announcement.id, { isActive: !announcement.isActive });
      toast.success(announcement.isActive ? 'Announcement deactivated' : 'Announcement activated');
      await loadAnnouncements();
    } catch (error) {
      toast.error('Failed to update announcement');
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-ink-muted">Loading...</div>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-ink">Announcements</h2>
          <p className="text-sm text-ink-muted mt-1">Create and manage announcements for your users</p>
        </div>
        <button
          onClick={() => {
            resetAnnouncementForm();
            setShowAnnouncementForm(true);
          }}
          className="btn btn-ink"
        >
          <Plus className="w-4 h-4" />
          New Announcement
        </button>
      </div>

      {/* Form Modal */}
      {showAnnouncementForm && (
        <div className="bg-canvas border border-edge p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-base font-semibold">
              {editingAnnouncement ? 'Edit Announcement' : 'New Announcement'}
            </h3>
            <button
              onClick={resetAnnouncementForm}
              className="p-1 hover:bg-surface-sunken"
            >
              <X className="w-5 h-5 text-ink-muted" />
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-ink-secondary mb-1">Title</label>
              <input
                type="text"
                value={announcementForm.title}
                onChange={(e) => setAnnouncementForm({ ...announcementForm, title: e.target.value })}
                placeholder="Announcement title"
                className="field"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-ink-secondary mb-1">Content (Markdown)</label>
              <textarea
                value={announcementForm.content}
                onChange={(e) => setAnnouncementForm({ ...announcementForm, content: e.target.value })}
                placeholder="Write your announcement content in Markdown..."
                rows={6}
                className="field field-mono"
              />
              <p className="text-xs text-ink-muted mt-1">Supports Markdown: **bold**, *italic*, [links](url), etc.</p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-ink-secondary mb-1">Type</label>
                <select
                  value={announcementForm.type}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, type: e.target.value as 'modal' | 'notification' })}
                  className="field"
                >
                  <option value="modal">Modal (popup)</option>
                  <option value="notification">Notification</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-ink-secondary mb-1">Priority</label>
                <input
                  type="number"
                  value={announcementForm.priority}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, priority: parseInt(e.target.value) || 0 })}
                  className="field"
                />
                <p className="text-xs text-ink-muted mt-1">Higher = shown first</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-ink-secondary mb-1">Expires On (optional)</label>
                <input
                  type="date"
                  value={announcementForm.expiresAt}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, expiresAt: e.target.value })}
                  className="field"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-ink-secondary mb-1">Target Audience</label>
                <select
                  value={announcementForm.targetRole}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, targetRole: e.target.value as '' | 'user' | 'admin' })}
                  className="field"
                >
                  <option value="">All users</option>
                  <option value="user">Regular users only</option>
                  <option value="admin">Admins only</option>
                </select>
              </div>
            </div>

            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={announcementForm.isActive}
                  onChange={(e) => setAnnouncementForm({ ...announcementForm, isActive: e.target.checked })}
                  className="w-4 h-4 accent-ink"
                />
                <span className="text-sm text-ink-secondary">Active (visible to users)</span>
              </label>
            </div>

            <div className="flex gap-2 pt-4">
              <button
                onClick={saveAnnouncement}
                disabled={!announcementForm.title || !announcementForm.content}
                className="btn btn-ink"
              >
                {editingAnnouncement ? 'Update Announcement' : 'Create Announcement'}
              </button>
              <button
                onClick={resetAnnouncementForm}
                className="btn"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Announcements List */}
      <div className="bg-canvas border border-edge overflow-hidden">
        {announcementsList.length === 0 ? (
          <div className="p-8 text-center text-ink-muted">
            <Megaphone className="w-12 h-12 mx-auto mb-3 text-ink-faint" />
            <p>No announcements yet</p>
            <p className="text-sm">Create your first announcement to notify users</p>
          </div>
        ) : (
          <div className="divide-y divide-edge-subtle">
            {announcementsList.map((announcement) => {
              const isExpired = announcement.expiresAt && new Date(announcement.expiresAt) < new Date();
              return (
                <div key={announcement.id} className="p-4 hover:bg-surface-sunken">
                  <div className="flex items-start justify-between">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h4 className="text-sm font-medium text-ink truncate">{announcement.title}</h4>
                        <span className="kicker text-ink">
                          {announcement.type}
                        </span>
                        {announcement.isActive && !isExpired ? (
                          <span className="kicker text-pine">
                            Active
                          </span>
                        ) : isExpired ? (
                          <span className="kicker">
                            Expired
                          </span>
                        ) : (
                          <span className="kicker text-signal">
                            Inactive
                          </span>
                        )}
                        {announcement.targetRole && (
                          <span className="kicker">
                            {announcement.targetRole}s only
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-ink-muted line-clamp-2 mb-2">{announcement.content}</p>
                      <div className="flex items-center gap-4 text-xs text-ink-muted">
                        <span>Priority: {announcement.priority}</span>
                        <span>Created: {new Date(announcement.createdAt).toLocaleDateString()}</span>
                        {announcement.expiresAt && (
                          <span>Expires: {new Date(announcement.expiresAt).toLocaleDateString()}</span>
                        )}
                        {announcement._count && (
                          <span>{announcement._count.dismissals} dismissed</span>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 ml-4">
                      <button
                        onClick={() => toggleAnnouncementActive(announcement)}
                        className={`p-2 hover:bg-surface-sunken ${
                          announcement.isActive ? 'text-pine' : 'text-ink-faint'
                        }`}
                        title={announcement.isActive ? 'Deactivate' : 'Activate'}
                      >
                        {announcement.isActive ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                      </button>
                      <button
                        onClick={() => startEditAnnouncement(announcement)}
                        className="p-2 hover:bg-surface-sunken text-ink-muted hover:text-ink"
                        title="Edit"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => deleteAnnouncement(announcement.id)}
                        className="p-2 hover:bg-surface-sunken text-signal"
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
