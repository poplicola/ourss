import { useState, useEffect } from 'react';
import { Trash2, Shield, ShieldOff, Search } from 'lucide-react';
import toast from 'react-hot-toast';
import { communityFetch } from '../../lib/community';
import type { User } from './types';

interface UsersTabProps {
  token: string;
  currentUserId?: string;
}

export default function UsersTab({ token, currentUserId }: UsersTabProps) {
  const [users, setUsers] = useState<User[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userPage, setUserPage] = useState(1);
  const [userTotal, setUserTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  async function loadUsers() {
    const params = new URLSearchParams({
      page: userPage.toString(),
      limit: '20',
      ...(userSearch && { search: userSearch }),
    });

    const response = await communityFetch(`/api/admin/users?${params}`, {
      headers: { 'Authorization': `Bearer ${token}` },
    });
    if (!response.ok) throw new Error('Failed to load users');
    const data = await response.json();
    setUsers(data.users);
    setUserTotal(data.pagination.total);
  }

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          page: userPage.toString(),
          limit: '20',
          ...(userSearch && { search: userSearch }),
        });

        const response = await communityFetch(`/api/admin/users?${params}`, {
          headers: { 'Authorization': `Bearer ${token}` },
        });
        if (!response.ok) throw new Error('Failed to load users');
        const data = await response.json();
        if (active) {
          setUsers(data.users);
          setUserTotal(data.pagination.total);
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
  }, [token, userPage, userSearch]);

  async function toggleUserRole(userId: string, currentRole: string) {
    try {
      const newRole = currentRole === 'admin' ? 'user' : 'admin';
      const newIsAdmin = newRole === 'admin';

      const response = await communityFetch(`/api/admin/users/${userId}`, {
        method: 'PATCH',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role: newRole, isAdmin: newIsAdmin }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to update user');
      }

      toast.success(`User role updated to ${newRole}`);
      await loadUsers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update user role');
    }
  }

  async function deleteUser(userId: string, username: string) {
    if (!confirm(`Are you sure you want to delete user "${username}"? This cannot be undone.`)) {
      return;
    }

    try {
      const response = await communityFetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        headers: { 'Authorization': `Bearer ${token}` },
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to delete user');
      }

      toast.success(`User "${username}" deleted`);
      await loadUsers();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete user');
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
    <div className="space-y-4">
      {/* Search */}
      <div className="bg-canvas border border-edge p-4">
        <div className="flex items-center gap-2">
          <Search className="w-4 h-4 text-ink-muted" />
          <input
            type="text"
            placeholder="Search users by username, email, or display name..."
            value={userSearch}
            onChange={(e) => {
              setUserSearch(e.target.value);
              setUserPage(1);
            }}
            className="flex-1 outline-none text-sm"
          />
        </div>
      </div>

      {/* Users Table */}
      <div className="bg-canvas border border-edge overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-edge-subtle">
            <thead className="bg-surface-sunken">
              <tr>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">User</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">Role</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">Activity</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-ink-muted uppercase tracking-wider">Joined</th>
                <th className="px-6 py-3 text-right text-xs font-medium text-ink-muted uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-canvas divide-y divide-edge-subtle">
              {users.map((user) => (
                <tr key={user.id}>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center">
                      <div>
                        <div className="text-sm font-medium text-ink">{user.displayName || user.username}</div>
                        <div className="text-xs text-ink-muted">@{user.username}</div>
                        <div className="text-xs text-ink-muted">{user.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <span className={`kicker ${user.isAdmin ? 'text-ink' : ''}`}>
                      {user.role}
                    </span>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-ink-muted">
                    <div>{user._count.subscriptions} feeds</div>
                    <div className="text-xs text-ink-muted">{user._count.shares} shares, {user._count.comments} comments</div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm text-ink-muted">
                    {new Date(user.createdAt).toLocaleDateString()}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-2">
                    {user.id !== currentUserId && (
                      <>
                        <button
                          onClick={() => toggleUserRole(user.id, user.role)}
                          className="kicker hover:text-ink"
                          title={user.isAdmin ? 'Remove admin' : 'Make admin'}
                        >
                          {user.isAdmin ? <ShieldOff className="w-4 h-4 inline" /> : <Shield className="w-4 h-4 inline" />}
                        </button>
                        <button
                          onClick={() => deleteUser(user.id, user.username)}
                          className="kicker text-signal hover:text-ink"
                          title="Delete user"
                        >
                          <Trash2 className="w-4 h-4 inline" />
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {userTotal > 20 && (
          <div className="bg-surface-sunken px-6 py-3 flex items-center justify-between border-t border-edge">
            <div className="text-sm text-ink-secondary">
              Showing {(userPage - 1) * 20 + 1} to {Math.min(userPage * 20, userTotal)} of {userTotal} users
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setUserPage(p => Math.max(1, p - 1))}
                disabled={userPage === 1}
                className="btn min-h-0 py-1"
              >
                Previous
              </button>
              <button
                onClick={() => setUserPage(p => p + 1)}
                disabled={userPage * 20 >= userTotal}
                className="btn min-h-0 py-1"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
