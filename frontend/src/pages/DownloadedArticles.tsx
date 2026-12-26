import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listDownloads, removeDownload } from '../lib/offline';
import type { DownloadedArticle } from '../lib/offline';

export default function DownloadedArticles() {
  const [articles, setArticles] = useState<DownloadedArticle[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const load = () => { void listDownloads().then(values => { if (active) setArticles(values); }).catch(failure => { if (active) setError(failure.message); }); };
    load(); window.addEventListener('ourss-offline-changed', load);
    return () => { active = false; window.removeEventListener('ourss-offline-changed', load); };
  }, []);
  return <main className="p-4 lg:p-8">
    <h1 className="text-3xl mb-4">Downloaded articles</h1>
    <p className="text-sm text-ink-secondary mb-6">Article text saved on this device for this account. Up to 50 articles or 15 MB, kept for 30 days. Images and discussions need a connection. Signing out removes downloads and unsynced changes.</p>
    {error && <p role="alert">{error}</p>}
    {!articles.length && <p className="text-ink-secondary">Open an article and choose Download to read it here without a connection.</p>}
    <ul>{articles.map(article => <li key={article.id} className="border-t border-edge py-4 flex gap-4 justify-between">
      <Link to={`/article/${encodeURIComponent(article.id)}`}><span className="kicker block mb-2">{article.feed.title}</span><span className="text-lg">{article.title}</span></Link>
      <button className="btn self-start" onClick={() => void removeDownload(article.id).catch(failure => setError(failure.message))}>Remove</button>
    </li>)}</ul>
  </main>;
}
