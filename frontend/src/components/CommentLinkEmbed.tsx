import { useState } from 'react';
import { Check, Eye, ExternalLink, Plus } from 'lucide-react';
import { useAuthStore, useFeedPreviewStore, useFeedsStore, useSearchFacetsStore } from '../store/useStore';
import { feeds as feedsApi } from '../lib/api';
import toast from 'react-hot-toast';

interface LinkData {
  url: string;
  feedUrl?: string;
  title?: string;
}

interface CommentLinkEmbedProps {
  links: LinkData[];
}

function normalizeUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '').toLowerCase();
}

export default function CommentLinkEmbed({ links }: CommentLinkEmbedProps) {
  const token = useAuthStore((state) => state.token)!;
  const subscribedFeeds = useFeedsStore((state) => state.feeds);
  const setFeeds = useFeedsStore((state) => state.setFeeds);
  const openPreview = useFeedPreviewStore((state) => state.openPreview);
  const invalidateFacets = useSearchFacetsStore((state) => state.invalidate);
  const [connectedUrls, setConnectedUrls] = useState<Set<string>>(new Set());
  const [connectingUrls, setConnectingUrls] = useState<Set<string>>(new Set());

  const linksWithFeeds = links.filter((link) => link.feedUrl);
  if (linksWithFeeds.length === 0) return null;

  const existingUrls = new Set(
    subscribedFeeds.map((sub) => (sub.feed?.url ? normalizeUrl(sub.feed.url) : '')).filter(Boolean)
  );

  async function handleConnect(link: LinkData) {
    if (!link.feedUrl) return;
    const key = normalizeUrl(link.feedUrl);
    setConnectingUrls((prev) => new Set(prev).add(key));
    try {
      await feedsApi.subscribe(token, { url: link.feedUrl });
      setConnectedUrls((prev) => new Set(prev).add(key));
      const updated = await feedsApi.getAll(token);
      setFeeds(updated);
      invalidateFacets();
      toast.success(`Connected to ${link.title || getDomain(link.url)}`);
    } catch (error: any) {
      if (error.message?.includes('already subscribed')) {
        setConnectedUrls((prev) => new Set(prev).add(key));
        toast('Already connected to this feed');
      } else {
        toast.error(error?.message || 'Failed to connect feed');
      }
    } finally {
      setConnectingUrls((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  function getDomain(url: string): string {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  }

  return (
    <div className="mt-2.5 space-y-2">
      {linksWithFeeds.map((link, index) => {
        const key = normalizeUrl(link.feedUrl!);
        const isConnected = connectedUrls.has(key) || existingUrls.has(key);
        const isConnecting = connectingUrls.has(key);
        const domain = getDomain(link.url);

        return (
          <div
            key={`${key}-${index}`}
            className="p-2.5 bg-surface-sunken border border-edge-subtle space-y-2"
          >
            <div className="min-w-0">
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[13px] font-semibold text-ink hover:text-accent-600 leading-snug inline-flex items-center gap-1 max-w-full"
              >
                <span className="truncate">{link.title || domain}</span>
                <ExternalLink className="w-3 h-3 shrink-0 text-ink-muted" />
              </a>
              <div className="kicker normal-case tracking-normal truncate">{domain}</div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  openPreview(link.feedUrl!);
                }}
                className="btn-preview inline-flex items-center gap-1 px-2 py-1 kicker uppercase"
              >
                <Eye className="w-3 h-3 stroke-[1.75]" />
                Preview
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleConnect(link);
                }}
                disabled={isConnected || isConnecting}
                className={`inline-flex items-center gap-1 px-2 py-1 kicker uppercase transition-colors ${
                  isConnected
                    ? 'border border-edge-subtle bg-canvas text-pine cursor-default'
                    : 'btn-connect'
                }`}
              >
                {isConnected ? (
                  <>
                    <Check className="w-3 h-3 stroke-[2]" />
                    Connected
                  </>
                ) : (
                  <>
                    <Plus className="w-3 h-3 stroke-[2]" />
                    {isConnecting ? 'Connecting…' : 'Connect'}
                  </>
                )}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
