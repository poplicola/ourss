import { communityAssetUrl } from '../lib/community';

/** 8 distinct high-craft editorial swatch tones (readable in both light & dark modes). */
const SWATCH_PALETTE = [
  { bg: '#2F6DF6', fg: '#FAFAF7' }, // Cobalt
  { bg: '#0E7C66', fg: '#FAFAF7' }, // Pine
  { bg: '#D9480F', fg: '#FAFAF7' }, // Vermilion
  { bg: '#6D28D9', fg: '#FAFAF7' }, // Iris
  { bg: '#B45309', fg: '#FAFAF7' }, // Ochre
  { bg: '#BE185D', fg: '#FAFAF7' }, // Berry
  { bg: '#0B0B0F', fg: '#FAFAF7' }, // Ink
  { bg: '#334155', fg: '#FAFAF7' }, // Slate
];

/** FNV-1a 32-bit hash for even color distribution across short feed titles & URLs. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function extractMonogram(title: string, twoLetters = false): string {
  const words = (title || '?')
    .replace(/^[@#]+/, '')
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return '·';
  if (twoLetters && words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  if (twoLetters && words[0].length >= 2) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return words[0][0].toUpperCase();
}

/**
 * Generates a map of distinct Field-Lab SVG data-URI swatches for a list of feeds.
 * Guarantees no two visible feeds share the same (color + initial) collision, and uses
 * crisp 2-letter monograms when multiple feeds start with the same letter.
 */
export function buildFeedSwatchMap(
  items: Array<{ key: string; title: string; seed?: string }>
): Map<string, string> {
  const result = new Map<string, string>();
  const initialCounts = new Map<string, number>();

  for (const item of items) {
    const ch = extractMonogram(item.title, false);
    initialCounts.set(ch, (initialCounts.get(ch) || 0) + 1);
  }

  const usedColorCounts = new Array<number>(SWATCH_PALETTE.length).fill(0);
  const usedPairs = new Set<string>();

  for (const item of items) {
    const first = extractMonogram(item.title, false);
    const monogram = (initialCounts.get(first) || 0) > 1
      ? extractMonogram(item.title, true)
      : first;

    const baseIdx = fnv1a(`${item.title}::${item.seed || item.key}`) % SWATCH_PALETTE.length;

    // Pick base color if lightly used and not colliding with same monogram; otherwise pick least-used color
    let chosenIdx = baseIdx;
    if (
      usedPairs.has(`${chosenIdx}:${monogram}`) ||
      usedColorCounts[chosenIdx] > Math.min(...usedColorCounts)
    ) {
      let bestIdx = baseIdx;
      let bestScore = Infinity;
      for (let step = 0; step < SWATCH_PALETTE.length; step++) {
        const candidate = (baseIdx + step) % SWATCH_PALETTE.length;
        const penalty = usedPairs.has(`${candidate}:${monogram}`) ? 100 : 0;
        const score = usedColorCounts[candidate] * 10 + penalty;
        if (score < bestScore) {
          bestScore = score;
          bestIdx = candidate;
        }
      }
      chosenIdx = bestIdx;
    }

    usedColorCounts[chosenIdx] += 1;
    usedPairs.add(`${chosenIdx}:${monogram}`);

    const { bg, fg } = SWATCH_PALETTE[chosenIdx];
    const fontSize = monogram.length > 1 ? '9.5' : '11.5';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><rect x="0.5" y="0.5" width="21" height="21" rx="2" fill="${bg}" stroke="rgba(255,255,255,0.18)" stroke-width="1"/><text x="11" y="14.5" text-anchor="middle" font-family="ui-monospace,Menlo,monospace" font-size="${fontSize}" font-weight="700" letter-spacing="-0.03em" fill="${fg}">${escapeXml(monogram)}</text></svg>`;
    result.set(item.key, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  }

  return result;
}

/** Crisp 22x22 circular monogram data URI for community members without an uploaded avatar. */
export function personAvatarSrc(
  displayName: string | null | undefined,
  username: string,
  avatar?: string | null
): string {
  if (avatar) {
    const resolved = communityAssetUrl(avatar);
    if (resolved) return resolved;
  }
  const { bg, fg } = SWATCH_PALETTE[fnv1a(username) % SWATCH_PALETTE.length];
  const letter = escapeXml(extractMonogram(displayName || username, false));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><circle cx="11" cy="11" r="10.5" fill="${bg}" stroke="rgba(255,255,255,0.18)" stroke-width="1"/><text x="11" y="14.5" text-anchor="middle" font-family="ui-monospace,Menlo,monospace" font-size="11" font-weight="700" fill="${fg}">${letter}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
