import { digestsAvailable } from './community';
/** One destination list for web controls and the native iOS tab adapter. */
export const readerTabs = [
  { id: 'read', title: 'Read', path: '/read', systemImage: 'book' },
  { id: 'friends', title: 'Table', path: '/friends', systemImage: 'person.2' },
  { id: 'digest', title: 'Digest', path: '/digest', systemImage: 'newspaper' },
  { id: 'discover', title: 'Discover', path: '/discover', systemImage: 'safari' },
  { id: 'me', title: 'Me', path: '/settings', systemImage: 'person.crop.circle' },
] as const;
// The selected server controls optional native destinations.
export function availableReaderTabs() {
  return readerTabs.filter(tab => digestsAvailable() || tab.id !== 'digest');
}
export type ReaderTabId = typeof readerTabs[number]['id'];
export function tabForPath(path: string): ReaderTabId {
  if (path === '/friends' || path === '/shares') return 'friends';
  // People and collaborative posts are tabs of Friends.
  if (/^\/(users?|collaborate)(\/|$)/.test(path)) return 'friends';
  if (path === '/digest' || path.startsWith('/digest/')) return 'digest';
  if (path === '/discover' || path.startsWith('/discover/')) return 'discover';
  if (/^\/(settings|admin|export|community)(\/|$)/.test(path)) return 'me';
  return 'read';
}
