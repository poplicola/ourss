import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SearchFacetsResponse } from '../../lib/api';
import type { RichInputElement } from '../../types/rich-input';
import { buildFeedSwatchMap, personAvatarSrc } from '../../utils/richOptionIcons';
import {
  CADENCE_FACET_OPTIONS,
  HAS_OPTIONS,
  IS_OPTIONS,
  OPEN_DATALISTS,
  SCOPE_OPTIONS,
  formatLensSchedule,
  shouldAutoDismissPopover,
} from './searchSyntax';

export function appendDatalist(
  host: HTMLElement,
  id: string,
  label: string,
  options: Array<{ value: string; text?: string; label?: string; imageSrc?: string }>
) {
  const dl = document.createElement('datalist');
  dl.id = id;
  dl.setAttribute('label', label);
  for (const opt of options) {
    const o = document.createElement('option');
    o.setAttribute('value', opt.value);
    if (opt.label && opt.label !== opt.value && opt.label !== (opt.text || opt.value)) {
      o.setAttribute('label', opt.label);
    }
    if (opt.imageSrc) {
      const img = document.createElement('img');
      img.src = opt.imageSrc;
      img.width = 22;
      img.height = 22;
      img.alt = '';
      o.appendChild(img);
    }
    o.appendChild(document.createTextNode(opt.text || opt.value));
    dl.appendChild(o);
  }
  host.appendChild(dl);
}

export function syncDatalists(
  el: RichInputElement,
  facets: SearchFacetsResponse | null,
  extraTopics: string[]
) {
  const existing = el.querySelectorAll('datalist');
  existing.forEach((node) => node.remove());

  const feedList = facets?.feeds || [];
  const feedSwatches = buildFeedSwatchMap(
    feedList.map((f) => ({ key: f.id, title: f.title, seed: f.url }))
  );

  const feedOpts = feedList.map((f) => {
    const statusLabel =
      f.unreadCount > 0
        ? `${f.unreadCount} unread`
        : f.isSubscribed && f.cadence && f.cadence !== 'today'
        ? formatLensSchedule(f.cadence)
        : f.isSubscribed
        ? 'connected'
        : `${f.subscriberCount} reader${f.subscriberCount === 1 ? '' : 's'}`;
    return {
      value: f.title,
      text: f.title,
      label: statusLabel,
      imageSrc: feedSwatches.get(f.id),
    };
  });
  appendDatalist(el, 'feed', 'Feed', feedOpts);

  const personOpts = (facets?.people || []).map((p) => ({
    value: p.username,
    text: p.displayName || p.username,
    label: `@${p.username}`,
    imageSrc: personAvatarSrc(p.displayName, p.username, p.avatar),
  }));
  appendDatalist(el, 'from', 'Person', personOpts);
  appendDatalist(el, 'person', 'Person', personOpts);

  appendDatalist(el, 'in', 'Scope', SCOPE_OPTIONS.map((option) => ({ ...option, text: option.label })));
  appendDatalist(el, 'has', 'Contains', HAS_OPTIONS);

  const folderOpts = (facets?.folders || []).map((folder) => ({
    value: folder.name,
    text: folder.name,
  }));
  appendDatalist(el, 'folder', 'Folder', folderOpts);

  const readbyOpts = (facets?.people || []).map((p) => ({
    value: p.username,
    text: p.displayName || p.username,
    label: `@${p.username} · ${p.feedCount} feed${p.feedCount === 1 ? '' : 's'}`,
    imageSrc: personAvatarSrc(p.displayName, p.username, p.avatar),
  }));
  appendDatalist(el, 'readby', 'Read by', readbyOpts);

  const citedList = facets?.cited || [];
  const citedSwatches = buildFeedSwatchMap(
    citedList.map((c) => ({ key: c.id, title: c.title, seed: c.url }))
  );
  const citedOpts = citedList.map((c) => ({
    value: c.title,
    text: c.title,
    label: `cited ${c.citedCount}×`,
    imageSrc: citedSwatches.get(c.id),
  }));
  appendDatalist(el, 'cited', 'Cited in footnotes', citedOpts);

  const topicMap = new Map<string, string>();
  for (const tc of facets?.topicCounts || []) {
    topicMap.set(tc.topic.toLowerCase(), `${tc.count} feeds`);
  }
  const topicEntries: Array<{ value: string; text: string; label?: string }> = (
    facets?.topicCounts || []
  ).map((tc) => ({
    value: tc.topic,
    text: tc.topic,
    label: `${tc.count} feeds`,
  }));
  for (const custom of extraTopics) {
    if (!topicMap.has(custom.toLowerCase())) {
      topicMap.set(custom.toLowerCase(), '');
      topicEntries.push({ value: custom, text: custom });
    }
  }
  appendDatalist(el, 'find', 'Find topic', topicEntries);
  appendDatalist(el, 'topic', 'Topic', topicEntries);

  appendDatalist(el, 'cadence', 'Cadence', CADENCE_FACET_OPTIONS);
  appendDatalist(el, 'is', 'Status', IS_OPTIONS);

  for (const open of OPEN_DATALISTS) {
    appendDatalist(el, open.id, open.label, []);
  }
}

/**
 * Applies a higher-priority Custom Highlight (`ourss-negated-value`) to values
 * of negated tokens (e.g. `-feed:"Kiln Diary"`) so exclusions glow warm rust/vermilion.
 */
export const activeRichInputs = new Set<RichInputElement>();

export function syncAllNegatedValueHighlights() {
  if (typeof window === 'undefined' || typeof CSS === 'undefined' || !('highlights' in CSS)) {
    return;
  }
  const HighlightCtor = (window as unknown as { Highlight?: new () => Highlight }).Highlight;
  if (!HighlightCtor) return;

  let hl = CSS.highlights.get('ourss-negated-value');
  if (!hl) {
    try {
      hl = new HighlightCtor();
      (hl as unknown as { priority?: number }).priority = 5;
      CSS.highlights.set('ourss-negated-value', hl);
    } catch {
      return;
    }
  }
  hl.clear();

  for (const el of activeRichInputs) {
    const input = el.inputElement as unknown as {
      createValueRange?: (s: number, e: number) => AbstractRange;
    } | null;
    if (!input || typeof input.createValueRange !== 'function') continue;
    const text = el.value || '';
    if (!text) continue;
    const parsed = typeof el.getParsedQuery === 'function' ? el.getParsedQuery() : null;
    if (!parsed) continue;
    for (const token of parsed.tokens) {
      if (token.type === 'keyword' && token.operator === '-' && token.rawValue) {
        const valueStart = token.end - token.rawValue.length;
        if (token.end > valueStart && token.end <= text.length) {
          try {
            hl.add(input.createValueRange(valueStart, token.end));
          } catch {
            // ignore transient range errors
          }
        }
      }
    }
  }
}

export interface RichInputLatestState {
  setQueryValue: (next: string) => void;
  commitSearch: (val: string) => void;
  navigableActions: Array<{ id: string; run: () => void }>;
  activeResultIdx: number;
  variant: 'topbar' | 'inline' | 'lens' | 'modal';
  onClose?: () => void;
  isInteractiveSheet: boolean;
}

export interface BindRichInputOptions {
  el: RichInputElement;
  latestRef: MutableRefObject<RichInputLatestState>;
  explicitArrowRef: MutableRefObject<boolean>;
  setPopoverActive: Dispatch<SetStateAction<boolean>>;
  setSheetOpen: Dispatch<SetStateAction<boolean>>;
  setShowSaveLens: Dispatch<SetStateAction<boolean>>;
  setIsFocused: Dispatch<SetStateAction<boolean>>;
  setActiveResultIdx: Dispatch<SetStateAction<number>>;
}

export function bindRichInputEvents({
  el,
  latestRef,
  explicitArrowRef,
  setPopoverActive,
  setSheetOpen,
  setShowSaveLens,
  setIsFocused,
  setActiveResultIdx,
}: BindRichInputOptions): () => void {
  activeRichInputs.add(el);
  syncAllNegatedValueHighlights();

  const popoverEl = el.shadowRoot?.querySelector('.popover') as HTMLElement | null;

  // Intercept internal popover open synchronously BEFORE it paints to enforce zero overlap
  const handleBeforeToggle = (e: Event) => {
    const te = e as ToggleEvent;
    if (te.newState === 'open') {
      const dismiss = shouldAutoDismissPopover(
        el,
        latestRef.current.isInteractiveSheet,
        explicitArrowRef.current
      );
      explicitArrowRef.current = false;
      if (dismiss) {
        e.preventDefault();
        queueMicrotask(() => {
          el.hideSuggestions?.();
          setPopoverActive(false);
        });
        return;
      }
      setPopoverActive(true);
    } else {
      setPopoverActive(false);
    }
  };

  const handleToggle = (e: Event) => {
    const te = e as ToggleEvent;
    if (te.newState === 'open') {
      if (
        shouldAutoDismissPopover(
          el,
          latestRef.current.isInteractiveSheet,
          explicitArrowRef.current
        )
      ) {
        el.hideSuggestions?.();
        setPopoverActive(false);
        return;
      }
      setPopoverActive(true);
    } else {
      setPopoverActive(false);
    }
  };

  const handleInput = () => {
    explicitArrowRef.current = false;
    const next = el.value;
    latestRef.current.setQueryValue(next);
    syncAllNegatedValueHighlights();

    if (shouldAutoDismissPopover(el, latestRef.current.isInteractiveSheet, false)) {
      el.hideSuggestions?.();
      setPopoverActive(false);
    }
    if (latestRef.current.variant === 'topbar') {
      setSheetOpen(true);
    }
  };

  const handleSelect = (e: Event) => {
    explicitArrowRef.current = false;
    const detail = (e as CustomEvent).detail;
    const next = typeof detail?.query === 'string' ? detail.query : el.value;
    latestRef.current.setQueryValue(next);
    syncAllNegatedValueHighlights();
    // When selecting a VALUE (e.g. feed:"Kiln Diary" or find:design), immediately dismiss popover
    // so the user lands cleanly on live results instead of a trailing keyword menu.
    if (detail?.type === 'value') {
      queueMicrotask(() => {
        el.hideSuggestions?.();
        setPopoverActive(false);
      });
    }
  };

  const handleSearch = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    const val = typeof detail?.value === 'string' ? detail.value : el.value;
    el.hideSuggestions?.();
    setPopoverActive(false);
    const { navigableActions: actions, activeResultIdx: idx } = latestRef.current;
    if (idx >= 0 && idx < actions.length) {
      actions[idx].run();
    } else {
      latestRef.current.commitSearch(val);
    }
  };

  const handleFocus = () => {
    setIsFocused(true);
    if (shouldAutoDismissPopover(el, latestRef.current.isInteractiveSheet, false)) {
      queueMicrotask(() => {
        el.hideSuggestions?.();
        setPopoverActive(false);
      });
    }
    if (latestRef.current.variant === 'topbar') {
      setSheetOpen(true);
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    setPopoverActive(false);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    const popoverOpen = Boolean(el.shadowRoot?.querySelector('.popover:popover-open'));

    if (e.key === 'Escape') {
      e.stopPropagation();
      if (popoverOpen) {
        el.hideSuggestions?.();
        setPopoverActive(false);
        return;
      }
      if (latestRef.current.variant === 'topbar') {
        setSheetOpen(false);
        setShowSaveLens(false);
        el.blur();
      } else if (latestRef.current.variant === 'modal') {
        latestRef.current.onClose?.();
      }
      return;
    }

    if (!popoverOpen && e.key === 'ArrowDown') {
      const count = latestRef.current.navigableActions.length;
      if (latestRef.current.isInteractiveSheet && count > 0 && el.value.trim()) {
        e.preventDefault();
        setActiveResultIdx((prev) => (prev + 1) % count);
        return;
      }
      explicitArrowRef.current = true;
    }

    if (!popoverOpen && latestRef.current.isInteractiveSheet && e.key === 'ArrowUp') {
      const count = latestRef.current.navigableActions.length;
      if (count > 0 && el.value.trim()) {
        e.preventDefault();
        setActiveResultIdx((prev) => (prev <= 0 ? count - 1 : prev - 1));
        return;
      }
    }

    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') {
      e.stopPropagation();
    }
  };

  popoverEl?.addEventListener('beforetoggle', handleBeforeToggle);
  popoverEl?.addEventListener('toggle', handleToggle);
  el.addEventListener('input', handleInput);
  el.addEventListener('rich-input-select', handleSelect);
  el.addEventListener('search', handleSearch);
  el.addEventListener('focus', handleFocus);
  el.addEventListener('blur', handleBlur);
  el.addEventListener('keydown', handleKeyDown);

  return () => {
    activeRichInputs.delete(el);
    syncAllNegatedValueHighlights();
    popoverEl?.removeEventListener('beforetoggle', handleBeforeToggle);
    popoverEl?.removeEventListener('toggle', handleToggle);
    el.removeEventListener('input', handleInput);
    el.removeEventListener('rich-input-select', handleSelect);
    el.removeEventListener('search', handleSearch);
    el.removeEventListener('focus', handleFocus);
    el.removeEventListener('blur', handleBlur);
    el.removeEventListener('keydown', handleKeyDown);
  };
}
