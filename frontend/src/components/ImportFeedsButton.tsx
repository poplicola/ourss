import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { feeds as feedsApi } from '../lib/api';
import { useAuthStore, useFeedsStore } from '../store/useStore';

/**
 * Brings a reader's feeds over from another RSS app. Every reader can export
 * its subscriptions as an OPML file; this takes that file.
 */
export default function ImportFeedsButton({ className = 'btn btn-paper' }: { className?: string }) {
  const token = useAuthStore((state) => state.token)!;
  const setFeeds = useFeedsStore((state) => state.setFeeds);
  const inputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.name.endsWith('.opml') && !file.name.endsWith('.xml')) {
      toast.error('Pick an OPML file (.opml or .xml)');
      return;
    }

    setImporting(true);
    try {
      const result = await feedsApi.importOpml(token, file);
      toast.success(
        `Imported ${result.summary.added}, skipped ${result.summary.skipped} already subscribed${result.summary.errors > 0 ? `, ${result.summary.errors} failed` : ''}`
      );
      setFeeds(await feedsApi.getAll(token));
      // The article list reloads when it hears this
      window.dispatchEvent(new Event('feeds-refreshed'));
    } catch (error: any) {
      toast.error(error.message || 'Failed to import OPML file');
    } finally {
      setImporting(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <>
      <input ref={inputRef} type="file" accept=".opml,.xml" onChange={handleFile} className="hidden" />
      <button type="button" onClick={() => inputRef.current?.click()} disabled={importing} className={className}>
        {importing ? 'Importing…' : 'Import from another reader'}
      </button>
    </>
  );
}
