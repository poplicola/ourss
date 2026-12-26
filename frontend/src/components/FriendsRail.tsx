import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { communityApiUrl, isNativeApp } from '../lib/community';
import { Check, ChevronDown } from 'lucide-react';

const filters = [
  { value: 'all', label: 'Everything' },
  { value: 'discussions', label: 'Discussions' },
  { value: 'shares', label: 'Shares' },
] as const;
export type TableFilter = typeof filters[number]['value'];

interface FriendsRailProps {
  filter?: TableFilter;
  onFilterChange?: (filter: TableFilter) => void;
  sticky?: boolean;
  action?: React.ReactNode;
}

// Collaborative posts are an optional server feature. Ask once per page load.
let collabEnabled: Promise<boolean> | null = null;
function serverHasCollab(): Promise<boolean> {
  if (!collabEnabled) {
    collabEnabled = fetch(communityApiUrl('/api/instance'))
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => data?.features?.collab === true)
      .catch(() => false);
  }
  return collabEnabled;
}

/**
 * One rail for everything social: what people shared, who is here, and the
 * posts written together. Each tab is its own route, so old links keep working.
 */
export default function FriendsRail({ sticky = true, action, filter = 'all', onFilterChange }: FriendsRailProps) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [showPosts, setShowPosts] = useState(false);

  useEffect(() => {
    // Web only, and only when this server has the feature switched on.
    if (isNativeApp()) return;
    let cancelled = false;
    serverHasCollab().then((enabled) => { if (!cancelled) setShowPosts(enabled); });
    return () => { cancelled = true; };
  }, []);

  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const activeFilter = filters.find(item => item.value === filter)!;
  const canFilter = pathname === '/friends' && Boolean(onFilterChange);

  useEffect(() => {
    setOpen(false);
  }, [pathname, filter]);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    function dismiss(event: Event) {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) {
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [open]);

  function closeMenu() {
    setOpen(false);
    trigger.current?.focus();
  }

  const tabs = [
    { label: canFilter && filter !== 'all' ? activeFilter.label : 'On the table', path: '/friends', active: pathname === '/friends' },
    { label: 'People', path: '/users', active: pathname === '/users' || pathname.startsWith('/user/') },
    ...(showPosts ? [{ label: 'Posts', path: '/collaborate', active: pathname.startsWith('/collaborate') }] : []),
  ];

  return (
    <nav className={`flex h-12 items-stretch gap-3 px-3 sm:gap-6 sm:px-6 border-b border-edge-subtle bg-canvas ${sticky ? 'sticky top-0 z-10' : 'relative'} ${showPosts ? 'max-[399px]:gap-1 max-[399px]:px-1' : 'max-[359px]:gap-2 max-[359px]:px-2'}`} aria-label="Table sections">
      {tabs.map(tab => {
        const dropdown = canFilter && tab.path === '/friends';
        return (
          <button
            key={tab.path}
            ref={dropdown ? trigger : undefined}
            type="button"
            aria-current={tab.active ? 'page' : undefined}
            aria-haspopup={dropdown ? 'menu' : undefined}
            aria-expanded={dropdown ? open : undefined}
            onClick={() => dropdown ? setOpen(!open) : navigate(tab.path)}
            onKeyDown={e => {
              if (dropdown && open && e.key === 'Escape') {
                e.stopPropagation();
                closeMenu();
              }
              if (dropdown && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
                e.preventDefault();
                e.stopPropagation();
                setOpen(true);
              }
            }}
            className={`inline-flex items-center gap-1 whitespace-nowrap text-[13px] sm:text-sm border-b-2 ${showPosts ? 'max-[359px]:text-xs max-[359px]:gap-0' : ''} ${tab.active ? 'border-ink text-ink font-semibold' : 'border-transparent text-ink-muted hover:text-ink'}`}
          >
            {tab.label}
            {dropdown && <ChevronDown size={14} aria-hidden />}
          </button>
        );
      })}
      {canFilter && open && (
        <div
          ref={menu}
          role="menu"
          aria-label="Table activity"
          className="absolute left-2 top-full w-44 border border-edge bg-canvas py-1 shadow-md sm:left-5"
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Escape') {
              e.preventDefault();
              closeMenu();
              return;
            }
            const items = Array.from(e.currentTarget.querySelectorAll('button'));
            const index = items.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === 'Tab' && e.shiftKey) {
              e.preventDefault();
              closeMenu();
              return;
            }
            const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: items.length - 1 }[e.key];
            if (next !== undefined) {
              e.preventDefault();
              items[(next + items.length) % items.length].focus();
            }
          }}
        >
          {filters.map(item => (
            <button
              type="button"
              key={item.value}
              role="menuitemradio"
              aria-checked={item.value === filter}
              tabIndex={-1}
              onClick={() => {
                closeMenu();
                if (filter !== item.value) onFilterChange?.(item.value);
              }}
              className="flex w-full min-h-11 items-center justify-between px-3 text-sm text-ink hover:bg-surface-sunken focus:bg-surface-sunken"
            >
              {item.label}
              {filter === item.value && <Check size={16} className="text-pine" aria-hidden />}
            </button>
          ))}
        </div>
      )}
      {action && <div className="ml-auto shrink-0 self-center">{action}</div>}
    </nav>
  );
}
