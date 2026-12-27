import { Check, Eye, Loader2, Plus, Sparkles } from 'lucide-react';
import { decodeHtmlEntities } from '../../utils/decodeHtml';
import type { MergedDiscoveryRow } from './searchSyntax';

export interface DiscoveryResultsSectionProps {
  items: MergedDiscoveryRow[];
  startIndex: number;
  activeResultIdx: number;
  connectingUrls: Set<string>;
  onHoverIndex: (idx: number) => void;
  onPreviewFeed: (targetUrl: string) => void;
  onQuickConnect: (targetUrl: string) => void;
}

export default function DiscoveryResultsSection({
  items,
  startIndex,
  activeResultIdx,
  connectingUrls,
  onHoverIndex,
  onPreviewFeed,
  onQuickConnect,
}: DiscoveryResultsSectionProps) {
  if (items.length === 0) return null;

  return (
    <section className="border-b border-edge-subtle">
      <div className="px-4 py-2 bg-surface-sunken border-b border-edge-subtle flex items-center justify-between">
        <span className="kicker text-ink flex items-center gap-1.5">
          <Sparkles className="w-3 h-3 text-pine" />
          DISCOVER & CONNECT · {items.length}
        </span>
      </div>
      {items.map((item, idx) => {
        const myIdx = startIndex + idx;
        const isAct = myIdx === activeResultIdx;
        const isConnecting = connectingUrls.has(item.targetUrl);
        return (
          <div
            key={item.key}
            onMouseEnter={() => onHoverIndex(myIdx)}
            className={`flex items-center gap-3 px-4 py-3 border-b border-edge-subtle last:border-b-0 border-l-2 ${
              isAct
                ? 'switchboard-row-active'
                : 'border-l-transparent hover:bg-surface-sunken'
            }`}
          >
            <div
              className="min-w-0 flex-1 cursor-pointer"
              onClick={() => onPreviewFeed(item.targetUrl)}
            >
              <div className="flex items-center gap-2 kicker">
                <span className="text-pine">{item.sourceBadge}</span>
                {item.cadenceLabel && <span>· {item.cadenceLabel}</span>}
                {item.metaText && <span>· {item.metaText}</span>}
              </div>
              <div className="text-[14px] font-semibold text-ink truncate mt-0.5">
                {decodeHtmlEntities(item.title)}
              </div>
              {item.description && (
                <div className="text-xs text-ink-muted truncate">{item.description}</div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreviewFeed(item.targetUrl);
                }}
                className="btn btn-preview min-h-0 py-1 px-2 text-[11px]"
                title="Preview recent posts & schedule"
              >
                <Eye className="w-3 h-3" />
                Preview
              </button>
              {item.isSubscribed ? (
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] px-2 py-1 border border-pine text-pine">
                  <Check className="w-3 h-3" />
                  {item.currentCadence && item.currentCadence !== 'today'
                    ? item.currentCadence
                    : 'Connected'}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={(e) => {
                    e.stopPropagation();
                    onQuickConnect(item.targetUrl);
                  }}
                  className="btn btn-connect min-h-0 py-1 px-2.5 text-[11px]"
                >
                  {isConnecting ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <>
                      <Plus className="w-3 h-3" />
                      Connect
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
