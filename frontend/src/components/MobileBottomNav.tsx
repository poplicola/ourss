import { useEffect, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { BookOpen, Users, Newspaper, Compass, User } from 'lucide-react';
import { availableReaderTabs, tabForPath, type ReaderTabId } from '../lib/navigation';
import { useNativeTabs } from '../hooks/useNativeTabs';

interface MobileBottomNavProps {
  obscured?: boolean;
}
const MODAL_SELECTOR = '[aria-modal="true"], dialog[open]';
const icons = { read: BookOpen, friends: Users, digest: Newspaper, discover: Compass, me: User };
export default function MobileBottomNav({ obscured = false }: MobileBottomNavProps) {
  const navigate = useNavigate();
  const tabs = availableReaderTabs();
  const { pathname } = useLocation();
  const active = tabForPath(pathname);
  const [modalOpen, setModalOpen] = useState(() =>
    typeof document !== 'undefined' && Boolean(document.querySelector(MODAL_SELECTOR))
  );
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const sync = () => setModalOpen(Boolean(document.querySelector(MODAL_SELECTOR)));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'aria-modal'],
    });
    return () => observer.disconnect();
  }, []);
  const select = (id: ReaderTabId) => {
    const tab = tabs.find(item => item.id === id);
    if (tab?.path) navigate(tab.path);
  };
  const hidden = obscured || modalOpen;
  const native = useNativeTabs(active, select, hidden);
  if (native || hidden) return null;
  return (
    <nav
      aria-label="Main navigation"
      className="mobile-tab-bar lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-canvas border-t border-edge-subtle safe-area-bottom"
    >
      <div className="mobile-tab-row flex items-stretch">
        {tabs.map(item => {
          const Icon = icons[item.id];
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => select(item.id)}
              aria-current={isActive ? 'page' : undefined}
              aria-label={item.title}
              className="mobile-tab relative flex flex-col items-center justify-center flex-1 min-w-0 gap-1"
            >
              <Icon
                aria-hidden="true"
                className="w-5 h-5 shrink-0"
                strokeWidth={isActive ? 2.2 : 1.65}
              />
              <span>{item.title}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
