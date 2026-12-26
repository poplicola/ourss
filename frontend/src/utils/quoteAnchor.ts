/**
 * A comment can be about one passage of an article. We store the passage as
 * plain text (the "quote") and find it again in the rendered article each time.
 * If the article has changed and the quote is gone, the comment simply shows in
 * the discussion list instead of beside the text.
 */

// Matches the server-side limit on a comment's quote.
export const MAX_QUOTE_LENGTH = 600;

/** A text selection, tidied into what we store: single spaces, trimmed, capped. */
export function cleanQuote(selectedText: string): string {
  return selectedText.replace(/\s+/g, ' ').trim().slice(0, MAX_QUOTE_LENGTH).trim();
}

export interface QuoteIndex {
  haystack: string;      // the article's text with all whitespace removed
  charNodes: Text[];     // for each character of haystack, the text node it came from
  charOffsets: number[]; // ...and its offset inside that node
}

/** Read the article's text once, so many quotes can be looked up against it. */
export function buildQuoteIndex(root: HTMLElement): QuoteIndex {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const charNodes: Text[] = [];
  const charOffsets: number[] = [];
  let haystack = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue || '';
    for (let offset = 0; offset < text.length; offset++) {
      if (/\s/.test(text[offset])) continue;
      haystack += text[offset];
      charNodes.push(node as Text);
      charOffsets.push(offset);
    }
  }
  return { haystack, charNodes, charOffsets };
}

/**
 * Find the quote in the indexed article and return a Range covering it, or null.
 * If the same words appear more than once, the first occurrence wins.
 *
 * Whitespace is ignored on both sides. A selection that crosses paragraphs
 * comes back from the browser with line breaks that aren't in the text nodes,
 * so comparing without whitespace is what makes those match.
 */
export function findQuoteRange(index: QuoteIndex, quote: string): Range | null {
  const needle = quote.replace(/\s+/g, '');
  if (!needle) return null;
  const { haystack, charNodes, charOffsets } = index;

  const start = haystack.indexOf(needle);
  if (start === -1) return null;
  const end = start + needle.length - 1;

  const range = document.createRange();
  range.setStart(charNodes[start], charOffsets[start]);
  range.setEnd(charNodes[end], charOffsets[end] + 1);
  return range;
}

/** Paint ranges with a named CSS highlight (::highlight(name)). No-op where unsupported. */
export function paintHighlight(name: string, ranges: Range[]): void {
  const registry = (CSS as any).highlights;
  const HighlightCtor = (window as any).Highlight;
  if (!registry || !HighlightCtor) return;
  if (ranges.length === 0) {
    registry.delete(name);
    return;
  }
  registry.set(name, new HighlightCtor(...ranges));
}
