import { useState } from 'react';
import { ExternalLink, Smartphone, X } from 'lucide-react';
import { isNativeApp } from '../lib/community';

const DISMISS_KEY = 'ourss-testflight-banner-dismissed';

interface TestFlightBannerProps {
  url: string | null | undefined;
  variant?: 'strip' | 'card' | 'share';
  className?: string;
}

function isValidTestflightHref(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'testflight.apple.com';
  } catch {
    return false;
  }
}

export default function TestFlightBanner({ url, variant = 'share', className = '' }: TestFlightBannerProps) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (variant === 'card') return false;
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (isNativeApp() || !isValidTestflightHref(url) || dismissed) {
    return null;
  }

  function handleDismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore storage errors in private browsing
    }
  }

  return (
    <aside
      data-testflight-banner="true"
      aria-label="iOS beta on TestFlight"
      className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 py-2 sm:flex sm:gap-3 ${
        variant === 'strip' ? 'border-b border-edge-subtle' : 'border border-edge-subtle border-l-pine bg-surface-sunken pl-3 pr-1 sm:pl-4'
      } ${className}`}
    >
      <Smartphone className="h-4 w-4 shrink-0 text-pine" aria-hidden="true" />
      <p className="min-w-0 text-sm font-medium text-ink">
        ourss for iPhone <span className="font-mono text-[11px] uppercase tracking-wider text-pine">· Beta</span>
      </p>
      <a
        href={url.trim()}
        target="_blank"
        rel="noopener noreferrer"
        className="col-start-2 row-start-2 inline-flex min-h-10 items-center gap-1.5 justify-self-start whitespace-nowrap text-sm font-semibold text-pine underline underline-offset-4 hover:text-ink sm:ml-auto sm:shrink-0"
      >
        Join via TestFlight
        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
      {variant !== 'card' && (
        <button
          type="button"
          onClick={handleDismiss}
          className="col-start-3 row-start-1 row-span-2 grid h-11 w-11 shrink-0 place-items-center text-ink-muted transition-colors hover:bg-canvas hover:text-ink sm:h-9 sm:w-9"
          aria-label="Dismiss TestFlight invite"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </aside>
  );
}
