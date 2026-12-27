export interface CommentUser {
  id: string;
  username: string;
  displayName: string | null;
  avatar: string | null;
}

export interface Comment {
  id: string;
  content: string;
  quote?: string | null;
  parentId?: string | null;
  links?: string | null;
  createdAt: string;
  user: CommentUser;
}

export interface Share {
  id: string;
  note?: string;
  isPublic: boolean;
  createdAt: string;
  user: CommentUser;
}

export interface Article {
  id: string;
  title: string;
  content: string | null;
  excerpt?: string | null;
  url: string;
  author?: string | null;
  imageUrl?: string | null;
  publishedAt?: string;
  isLiked: boolean;
  isRead?: boolean;
  offlineCopy?: boolean;
  feed: {
    id: string;
    title: string;
    url?: string;
    siteUrl?: string | null;
  };
  _count: {
    likes: number;
  };
  comments: Comment[];
  shares: Share[];
}

export interface DiscussionItem {
  id: string;
  type: 'comment' | 'share';
  content: string;
  quote?: string | null;
  links?: string | null;
  createdAt: string;
  user: CommentUser;
  isPublic?: boolean;
}

// Room the margin notes need to the right of the reading column
export const MARGIN_NOTES_MIN_PX = 272;

// What scrolls the page around an element: the nearest scrolling box, or the window
export function scrollerOf(el: Element | null): Element | Window {
  for (let node = el; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) {
      return node;
    }
  }
  return window;
}

export function readingMinutes(html: string): number {
  const text = html.replace(/<[^>]+>/g, ' ');
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 230));
}
