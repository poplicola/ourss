import { useAuthStore } from '../store/useStore';
import { useEffect, useState } from 'react';
import { Download, Check } from 'lucide-react';
import { downloadArticle, getDownloadedArticle, removeDownload, setArticleState } from '../lib/offline';
import type { DownloadedArticle } from '../lib/offline';
import toast from 'react-hot-toast';

type Article = Omit<DownloadedArticle, 'comments' | 'shares' | 'downloadedAt' | 'offlineCopy'>;
export default function OfflineActions({ article }: { article: Article }) {
  const token = useAuthStore(state => state.token)!;
  const [downloaded, setDownloaded] = useState(false);
  const [read, setRead] = useState(!!article.isRead);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setRead(!!article.isRead);
    let active = true;
    void getDownloadedArticle(article.id).then(value => { if (active) setDownloaded(!!value); }).catch(() => {});
    return () => { active = false; };
  }, [article.id, article.isRead]);
  async function download() {
    setBusy(true);
    try {
      if (downloaded) { await removeDownload(article.id); setDownloaded(false); toast.success('Download removed'); }
      else { await downloadArticle(article); setDownloaded(true); toast.success('Article text downloaded for offline reading'); }
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Could not save this article.'); }
    finally { setBusy(false); }
  }
  async function markRead() {
    setBusy(true);
    try { await setArticleState(article.id, { read: !read }, token); setRead(!read); }
    catch (error) { toast.error(error instanceof Error ? error.message : 'Could not save this change.'); }
    finally { setBusy(false); }
  }
  return <>
    <button className="tool" disabled={busy} onClick={() => void markRead()}><span>{read ? 'Mark unread' : 'Mark read'}</span></button>
    <button className={`tool ${downloaded ? 'is-on' : ''}`} disabled={busy} onClick={() => void download()} title={downloaded ? 'Remove downloaded text' : 'Download article text'}>{downloaded ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}<span>{downloaded ? 'Downloaded' : 'Download'}</span></button>
  </>;
}
