import { unregisterPush } from './NativePush';
import { flushAuthStorage } from '../lib/authStorage';
import { communityAssetUrl, isNativeApp, selectedCommunity, communityFetch } from '../lib/community';
import { Menu, Search, Settings, LogOut, FileDown, Shield, Sun, Moon } from 'lucide-react';
import NotificationPanel from './NotificationPanel';
import { useAuthStore } from '../store/useStore';
import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../hooks/useTheme';

interface MobileHeaderProps {
  onSearch: () => void;
  onMenuClick: () => void;
}

export default function MobileHeader({ onMenuClick, onSearch }: MobileHeaderProps) {
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();
  const user = useAuthStore((state) => state.user);
  const clearAuth = useAuthStore((state) => state.clearAuth);
  const token = useAuthStore((state) => state.token)!;
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: PointerEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsUserMenuOpen(false);
        menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
      }
    }
    if (isUserMenuOpen) {
      document.addEventListener('pointerdown', handleClickOutside);
      document.addEventListener('keydown', handleEscape);
      return () => {
        document.removeEventListener('pointerdown', handleClickOutside);
        document.removeEventListener('keydown', handleEscape);
      };
    }
  }, [isUserMenuOpen]);

  function go(path: string) {
    navigate(path);
    setIsUserMenuOpen(false);
  }

  async function handleLogout() {
    await unregisterPush(token);
    try { await communityFetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }); }
    catch { /* Offline logout still removes local credentials and downloads. */ }
    finally { clearAuth(); await flushAuthStorage(); navigate('/login'); setIsUserMenuOpen(false); }
  }

  const menuItem = 'mobile-account-item min-h-11 w-full flex items-center gap-3 px-4 py-2.5 text-sm text-ink-secondary hover:bg-surface-sunken border-b border-edge-subtle last:border-b-0';

  return (
    <header className="mobile-header lg:hidden fixed top-0 left-0 right-0 bg-canvas border-b border-edge z-40 safe-area-top">
      <div className="mobile-header-row flex items-center h-12">
        <button
          onClick={onMenuClick}
          className="mobile-header-action h-full px-3 text-ink-secondary"
          aria-label="Open feeds"
        >
          <Menu className="w-5 h-5" strokeWidth={1.75} />
        </button>

        <button
          onClick={() => navigate('/read')}
          className="wordmark text-lg px-3 min-h-11"
          aria-label="ourss home"
        >
          ou<em>r</em>ss
        </button>

        <div className="flex-1" />

        <div className="flex items-center h-full">
          <button
            onClick={onSearch}
            className="mobile-header-action h-full px-3 text-ink-secondary"
            aria-label="Search your articles"
          >
            <Search className="w-5 h-5" strokeWidth={1.75} />
          </button>
          <div className="mobile-header-notifications h-full flex items-center">
            <NotificationPanel />
          </div>

          <div className="relative h-full" ref={menuRef}>
            <button
              onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
              className="mobile-header-action h-full px-3 flex items-center"
              aria-label="Account menu"
              aria-expanded={isUserMenuOpen}
              aria-controls="mobile-account-menu"
            >
              {user?.avatar ? (
                <img
                  src={communityAssetUrl(user.avatar)}
                  alt={user.username}
                  className="w-7 h-7 rounded-full object-cover avatar-duotone"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-ink text-canvas flex items-center justify-center font-mono text-xs">
                  {user?.username?.[0]?.toUpperCase() || 'U'}
                </div>
              )}
            </button>

            {isUserMenuOpen && (
              <div id="mobile-account-menu" className="mobile-account-menu absolute right-0 top-full mt-2 w-64 bg-canvas border border-edge-subtle z-50 animate-fade-in">
                <div className="px-4 py-3 border-b border-edge-subtle">
                  <div className="kicker break-all">{selectedCommunity()?.name || window.location.host}</div>
                  <div className="text-sm font-semibold text-ink">{user?.displayName || user?.username}</div>
                </div>
                {isNativeApp() && <button onClick={() => go('/community')} className={menuItem}>Switch community</button>}
                <button onClick={() => go('/downloads')} className={menuItem}><FileDown className="w-4 h-4" />Downloads</button>
                <button onClick={toggleTheme} className={menuItem}>
                  {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                  {isDark ? 'Light mode' : 'Dark mode'}
                </button>
                <button onClick={() => go('/settings')} className={menuItem}>
                  <Settings className="w-4 h-4" />
                  Settings
                </button>
                <button onClick={() => go('/export')} className={menuItem}>
                  <FileDown className="w-4 h-4" />
                  Export
                </button>
                {user?.isAdmin && (
                  <button onClick={() => go('/admin')} className={menuItem}>
                    <Shield className="w-4 h-4" />
                    Admin
                  </button>
                )}
                <button onClick={handleLogout} className={`${menuItem} text-signal`}>
                  <LogOut className="w-4 h-4" />
                  Log out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
