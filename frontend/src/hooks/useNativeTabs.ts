import { useEffect, useRef, useState } from 'react';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { TabBar } from '@capawesome/capacitor-tab-bar';
import { availableReaderTabs, type ReaderTabId } from '../lib/navigation';

// Serialize lifecycle work: StrictMode, logout and rotation must not leave an old
// listener or a late show() attached to a new account/screen.
let operations = Promise.resolve();
function enqueue(work: () => Promise<void>) {
  const result = operations.then(work);
  operations = result.catch(() => {});
  return result;
}
export function useNativeTabs(active: ReaderTabId, onSelect: (id: ReaderTabId) => void, obscured: boolean) {
  const [compact, setCompact] = useState(() => matchMedia('(max-width: 1023px)').matches);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const select = useRef(onSelect);
  select.current = onSelect;
  const tabIds = availableReaderTabs().map(tab => tab.id).join(',');
  const enabled = Capacitor.getPlatform() === 'ios' && compact && !failed;
  useEffect(() => {
    const query = matchMedia('(max-width: 1023px)');
    const change = () => setCompact(query.matches);
    query.addEventListener('change', change);
    return () => query.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const tabs = availableReaderTabs();
    let cancelled = false;
    let listener: PluginListenerHandle | undefined;
    void enqueue(async () => {
      if (cancelled) return;
      listener = await TabBar.addListener('tabSelected', ({ id }) => {
        if (!cancelled && tabs.some(tab => tab.id === id)) select.current(id as ReaderTabId);
      });
      await TabBar.setTabs({ tabs: tabs.map(({ id, title, systemImage }) => ({ id, title, systemImage })) });
      if (!cancelled) setReady(true);
    }).catch(() => { if (!cancelled) { setReady(false); setFailed(true); } });
    return () => {
      cancelled = true;
      setReady(false);
      document.documentElement.classList.remove('native-tabs');
      void enqueue(async () => { await listener?.remove(); await TabBar.hide(); }).catch(() => {});
    };
  }, [enabled, tabIds]);
  useEffect(() => {
    if (!enabled || !ready) return;
    let cancelled = false;
    void enqueue(async () => {
      if (cancelled) return;
      await TabBar.selectTabById({ id: active });
      if (obscured) await TabBar.hide(); else await TabBar.show();
      if (!cancelled) document.documentElement.classList.toggle('native-tabs', !obscured);
    }).catch(() => {
      if (!cancelled) { setReady(false); setFailed(true); document.documentElement.classList.remove('native-tabs'); }
      void TabBar.hide().catch(() => {});
    });
    return () => { cancelled = true; };
  }, [enabled, ready, active, obscured]);
  return enabled && ready;
}
