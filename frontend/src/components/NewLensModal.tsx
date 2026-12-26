import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp, Globe, Loader2, Lock, X } from 'lucide-react';
import { lenses as lensesApi } from '../lib/api';
import { useAuthStore, useFeedsStore, useLensesStore, useSearchFacetsStore } from '../store/useStore';
import toast from 'react-hot-toast';

interface NewLensModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const STARTER_IDEAS: Array<{
  name: string;
  description: string;
  topic: string;
  onlyDiscussed: boolean;
  onlyTable: boolean;
  onlyUnread: boolean;
}> = [
  {
    name: 'Active discussions',
    description: 'Articles with comments',
    topic: '',
    onlyDiscussed: true,
    onlyTable: false,
    onlyUnread: false,
  },
  {
    name: 'Shared & unread',
    description: 'Unread shares from the Table',
    topic: '',
    onlyDiscussed: false,
    onlyTable: true,
    onlyUnread: true,
  },
  {
    name: 'Design & type',
    description: 'Design or typography',
    topic: 'design or typography',
    onlyDiscussed: false,
    onlyTable: false,
    onlyUnread: false,
  },
];

function buildQueryFromFields(opts: {
  topic: string;
  onlyDiscussed: boolean;
  onlyTable: boolean;
  onlyUnread: boolean;
  selectedFeed: string;
}): string {
  const parts: string[] = [];
  if (opts.onlyTable) parts.push('in:friends');
  if (opts.onlyDiscussed) parts.push('has:comments');
  if (opts.onlyUnread) parts.push('is:unread');
  if (opts.selectedFeed) {
    const escaped = opts.selectedFeed.includes(' ')
      ? `"${opts.selectedFeed.replace(/"/g, '')}"`
      : opts.selectedFeed;
    parts.push(`feed:${escaped}`);
  }
  const cleanTopic = opts.topic.trim().replace(/"[^"]*"|\s+(or|and)(?=\s)/gi,
    (word, joiner?: string) => joiner ? word.toUpperCase() : word
  );
  // Keep every alternative subject to the selected filters.
  if (cleanTopic) {
    parts.push(parts.length && /\sOR\s/.test(cleanTopic) ? `(${cleanTopic})` : cleanTopic);
  }
  return parts.join(' ').trim();
}

function suggestName(opts: {
  topic: string;
  onlyDiscussed: boolean;
  onlyTable: boolean;
  onlyUnread: boolean;
  selectedFeed: string;
}): string {
  const cleanTopic = opts.topic.trim().replace(/\b(?:OR|AND)\b/gi, '/').replace(/\s+/g, ' ');
  if (cleanTopic) {
    return cleanTopic
      .slice(0, 42)
      .split(' ')
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
      .join(' ');
  }
  if (opts.selectedFeed) return opts.selectedFeed.slice(0, 42);
  if (opts.onlyDiscussed) return 'Active discussions';
  if (opts.onlyTable && opts.onlyUnread) return 'Unread on the Table';
  if (opts.onlyTable) return 'Table highlights';
  if (opts.onlyUnread) return 'Unread queue';
  return '';
}

export default function NewLensModal({ isOpen, onClose }: NewLensModalProps) {
  const navigate = useNavigate();
  const token = useAuthStore((s) => s.token)!;
  const feeds = useFeedsStore((s) => s.feeds);
  const addLens = useLensesStore((s) => s.addLens);
  const invalidateFacets = useSearchFacetsStore((s) => s.invalidate);

  const [topic, setTopic] = useState('');
  const [onlyDiscussed, setOnlyDiscussed] = useState(false);
  const [onlyTable, setOnlyTable] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [selectedFeed, setSelectedFeed] = useState('');
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [isShared, setIsShared] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [customRule, setCustomRule] = useState('');
  const [saving, setSaving] = useState(false);

  const generatedQuery = useMemo(
    () => buildQueryFromFields({ topic, onlyDiscussed, onlyTable, onlyUnread, selectedFeed }),
    [topic, onlyDiscussed, onlyTable, onlyUnread, selectedFeed]
  );

  const effectiveQuery = showAdvanced ? customRule.trim() : generatedQuery;

  useEffect(() => {
    if (!isOpen) return;
    setTopic('');
    setOnlyDiscussed(false);
    setOnlyTable(false);
    setOnlyUnread(false);
    setSelectedFeed('');
    setName('');
    setNameTouched(false);
    setDescription('');
    setIsShared(false);
    setShowAdvanced(false);
    setCustomRule('');
  }, [isOpen]);

  useEffect(() => {
    if (!nameTouched) {
      setName(suggestName({ topic, onlyDiscussed, onlyTable, onlyUnread, selectedFeed }));
    }
  }, [topic, onlyDiscussed, onlyTable, onlyUnread, selectedFeed, nameTouched]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, saving, onClose]);

  if (!isOpen) return null;

  function applyStarter(idea: (typeof STARTER_IDEAS)[number]) {
    setTopic(idea.topic);
    setOnlyDiscussed(idea.onlyDiscussed);
    setOnlyTable(idea.onlyTable);
    setOnlyUnread(idea.onlyUnread);
    setSelectedFeed('');
    setName(idea.name);
    setNameTouched(true);
    setDescription(idea.description);
    setShowAdvanced(false);
    setCustomRule('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const finalName = name.trim();
    const finalQuery = effectiveQuery.trim();
    if (!finalName || !finalQuery || saving) return;

    setSaving(true);
    try {
      const created = await lensesApi.create(token, {
        name: finalName,
        query: finalQuery,
        description: description.trim() || undefined,
        cadence: 'lens',
        isShared,
      });
      addLens(created);
      invalidateFacets();
      toast.success(`Created lens “${created.name}”`);
      onClose();
      navigate(`/lens/${created.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not create lens');
    } finally {
      setSaving(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 bg-black/45 z-[95] flex items-center justify-center p-4 backdrop-animate"
      onClick={() => { if (!saving) onClose(); }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-lens-title"
        onClick={(e) => e.stopPropagation()}
        className="bg-canvas border border-edge max-w-xl w-full max-h-[94dvh] overflow-y-auto modal-animate"
      >
        <div className="px-5 h-12 flex items-center justify-between border-b border-edge bg-canvas sticky top-0 z-10">
          <h2 id="new-lens-title" className="text-xl font-semibold">New lens</h2>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-3 -mr-3 text-ink-muted hover:text-ink"
            aria-label="Close new lens dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-4 sm:px-5 pt-4 space-y-4">
          <p className="text-sm text-ink-secondary leading-relaxed">
            Folders group whole feeds. <strong className="font-semibold text-ink">A lens gathers matching articles across all your feeds</strong> and updates automatically.
          </p>

          <div>
            <div className="label">Start with an example</div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              {STARTER_IDEAS.map((idea) => (
                <button
                  key={idea.name}
                  type="button"
                  onClick={() => applyStarter(idea)}
                  className="flex items-center justify-between gap-2 sm:block text-left px-3 py-2.5 min-h-11 border border-edge-subtle bg-surface-sunken hover:border-ink hover:bg-canvas transition-colors"
                >
                  <span className="text-[13px] font-semibold text-ink">{idea.name}</span>
                  <span className="text-xs text-ink-muted text-right sm:block sm:text-left sm:mt-1 leading-snug">
                    {idea.description}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {!showAdvanced && (
            <div className="space-y-3">
              <div>
                <label htmlFor="lens-topic-input" className="label">
                  Topic or keywords
                </label>
                <input
                  id="lens-topic-input"
                  type="text"
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. typography or craft"
                  className="field text-base sm:text-[15px]"
                  aria-describedby="lens-topic-help"
                />
              </div>

              {/* Friendly filter chips */}
              <div>
                <p id="lens-topic-help" className="text-[13px] text-ink-muted mb-2">
                  Enter a topic, choose a filter, or combine both.
                </p>
                <div className="flex flex-wrap gap-2">
                  {[
                    { label: 'Has discussion', active: onlyDiscussed, toggle: () => setOnlyDiscussed((v) => !v) },
                    { label: 'Shared on the Table', active: onlyTable, toggle: () => setOnlyTable((v) => !v) },
                    { label: 'Unread only', active: onlyUnread, toggle: () => setOnlyUnread((v) => !v) },
                  ].map((chip) => (
                    <button
                      key={chip.label}
                      type="button"
                      onClick={chip.toggle}
                      aria-pressed={chip.active}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-2 min-h-11 sm:min-h-0 border text-[13px] transition-colors ${
                        chip.active
                          ? 'border-pine bg-pine text-canvas'
                          : 'border-edge-subtle bg-canvas text-ink-secondary hover:border-ink hover:text-ink'
                      }`}
                    >
                      {chip.active && <Check className="w-3 h-3" aria-hidden="true" />}
                      {chip.label}
                    </button>
                  ))}
                </div>

                {feeds.length > 0 && (
                  <div className="mt-3">
                    <label htmlFor="lens-feed-select" className="block text-xs text-ink-muted mb-1">
                      Search in
                    </label>
                    <select
                      id="lens-feed-select"
                      value={selectedFeed}
                      onChange={(e) => setSelectedFeed(e.target.value)}
                      className="field text-base sm:text-sm py-1.5"
                    >
                      <option value="">All of my feeds</option>
                      {feeds.map((sub) => (
                        <option key={sub.id} value={sub.feed.title}>
                          {sub.title || sub.feed.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Collapsible advanced query rule */}
          <div className="border-t border-edge-subtle pt-3">
            <button
              type="button"
              onClick={() => {
                if (!showAdvanced) setCustomRule(generatedQuery);
                setShowAdvanced((v) => !v);
              }}
              aria-expanded={showAdvanced}
              className="inline-flex items-center gap-1.5 kicker text-ink-muted hover:text-ink transition-colors"
            >
              {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              {showAdvanced ? 'Return to simple filters' : 'Advanced search'}
            </button>
            {showAdvanced && (
              <div className="mt-2 space-y-1.5">
                <input
                  type="text"
                  aria-label="Advanced search filter"
                  value={customRule}
                  onChange={(e) => setCustomRule(e.target.value)}
                  placeholder='e.g. has:comments in:friends typography -feed:"Daily"'
                  className="field field-mono text-xs"
                />
                <p className="text-xs text-ink-muted">
                  Returning to simple filters discards advanced edits. You can use <code className="font-mono">in:friends</code>, <code className="font-mono">has:comments</code>, <code className="font-mono">is:unread</code>, <code className="font-mono">feed:"Name"</code>, <code className="font-mono">OR</code>, and <code className="font-mono">-term</code>.
                </p>
              </div>
            )}
          </div>

          {/* Name & visibility */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-edge-subtle">
            <div>
              <label htmlFor="lens-name-input" className="label">Lens name</label>
              <input
                id="lens-name-input"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameTouched(true);
                }}
                placeholder="e.g. Architecture notes"
                maxLength={80}
                required
                className="field text-base sm:text-[15px]"
              />
            </div>
            <div>
              <label htmlFor="lens-desc-input" className="label">Short note <span className="font-normal normal-case tracking-normal text-ink-muted">(optional)</span></label>
              <input
                id="lens-desc-input"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What belongs in this view?"
                maxLength={240}
                className="field text-base sm:text-[15px]"
              />
            </div>
          </div>

          {/* Visibility toggle */}
          <div className="flex items-center justify-between gap-3 border border-edge-subtle bg-surface-sunken px-3.5 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              {isShared ? (
                <Globe className="w-4 h-4 text-pine shrink-0" aria-hidden="true" />
              ) : (
                <Lock className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">
                  {isShared ? 'Shared lens' : 'Private lens'}
                </div>
                <div className="text-xs text-ink-muted">
                  {isShared
                    ? 'Other members can view and copy this lens.'
                    : 'Only you can see this lens.'}
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-label="Share lens with your community"
              aria-checked={isShared}
              onClick={() => setIsShared((v) => !v)}
              className={`switch shrink-0 before:absolute before:-inset-3 ${isShared ? 'is-on' : ''}`}
            />
          </div>

          {/* Actions */}
          <div className="sticky bottom-0 flex items-center justify-end gap-2 py-3 bg-canvas border-t border-edge-subtle">
            <button type="button" onClick={onClose} disabled={saving} className="btn btn-quiet">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim() || !effectiveQuery.trim()}
              className="btn btn-ink"
            >
              {saving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Creating…
                </>
              ) : (
                'Create lens'
              )}
            </button>
          </div>
        </form>
      </section>
    </div>,
    document.body
  );
}
