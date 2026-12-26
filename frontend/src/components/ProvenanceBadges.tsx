import type { ProvenanceBadge } from '../lib/api';

interface ProvenanceBadgesProps {
  badges?: ProvenanceBadge[] | null;
  max?: number;
  excludeKinds?: Array<ProvenanceBadge['kind']>;
  className?: string;
}

const KIND_PRIORITY: Record<ProvenanceBadge['kind'], number> = {
  blogroll: 0,
  footnote: 1,
  smallweb: 2,
  marginalia: 3,
  arena: 4,
  hn: 5,
  scholar: 6,
  rss: 7,
  craft: 8,
};

const SINGLE_PER_KIND = new Set<ProvenanceBadge['kind']>([
  'blogroll',
  'smallweb',
  'hn',
  'scholar',
  'marginalia',
  'arena',
  'rss',
]);

function chipVariantClass(kind: ProvenanceBadge['kind']): string {
  switch (kind) {
    case 'smallweb':
    case 'blogroll':
    case 'footnote':
      return 'provenance-chip--vouch';
    case 'marginalia':
    case 'arena':
    case 'hn':
    case 'scholar':
      return 'provenance-chip--source';
    case 'rss':
    case 'craft':
    default:
      return 'provenance-chip--craft';
  }
}

/**
 * Deduplicates provenance badges, ensuring single-slot kinds like `blogroll` keep ONLY
 * the single richest/longest receipt (e.g. "Linked by Common Rooms, The Slow Web"
 * always subsumes "Linked by Common Rooms").
 */
export function normalizeProvenanceBadges(
  badges: ProvenanceBadge[] | null | undefined,
  excludeKinds?: Array<ProvenanceBadge['kind']>
): ProvenanceBadge[] {
  if (!badges || badges.length === 0) return [];
  const excluded = excludeKinds ? new Set(excludeKinds) : null;

  const bySingleKind = new Map<ProvenanceBadge['kind'], ProvenanceBadge>();
  const others: ProvenanceBadge[] = [];
  const seenExact = new Set<string>();

  for (const badge of badges) {
    if (!badge?.label) continue;
    if (excluded?.has(badge.kind)) continue;
    const label = badge.label.trim();
    if (!label) continue;

    if (SINGLE_PER_KIND.has(badge.kind)) {
      const existing = bySingleKind.get(badge.kind);
      if (!existing || label.length > existing.label.length) {
        bySingleKind.set(badge.kind, {
          ...badge,
          label,
          detail: badge.detail || existing?.detail,
        });
      } else if (!existing.detail && badge.detail) {
        bySingleKind.set(badge.kind, { ...existing, detail: badge.detail });
      }
      continue;
    }

    const key = `${badge.kind}::${label.toLowerCase()}`;
    if (seenExact.has(key)) continue;
    seenExact.add(key);
    others.push({ ...badge, label });
  }

  return [...bySingleKind.values(), ...others].sort(
    (a, b) => (KIND_PRIORITY[a.kind] ?? 9) - (KIND_PRIORITY[b.kind] ?? 9)
  );
}

export default function ProvenanceBadges({
  badges,
  max = 4,
  excludeKinds,
  className = '',
}: ProvenanceBadgesProps) {
  const ordered = normalizeProvenanceBadges(badges, excludeKinds).slice(0, max);
  if (ordered.length === 0) return null;

  return (
    <div className={`flex flex-wrap items-center gap-1.5 min-w-0 ${className}`}>
      {ordered.map((badge) => {
        const tooltip = badge.detail ? `${badge.label} — ${badge.detail}` : badge.label;
        return (
          <span
            key={`${badge.kind}-${badge.label}`}
            title={tooltip}
            className={`provenance-chip ${chipVariantClass(badge.kind)}`}
          >
            <span className="break-words">{badge.label}</span>
          </span>
        );
      })}
    </div>
  );
}
