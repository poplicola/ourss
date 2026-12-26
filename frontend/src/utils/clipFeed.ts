/** Returns true when a feed URL represents a non-RSS clipped web link (`clip://<domain>`). */
export function isClipFeedUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.toLowerCase().startsWith('clip://');
}
